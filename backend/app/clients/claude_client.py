"""The only place that talks to the Anthropic API.

One call per tutor turn with structured output, so the reply always comes back as
{reply, intent, mood, asks_back}. The stable part of the system prompt (role, rules, lesson
material) is cached; the card and the turn rules follow uncached.
"""
from __future__ import annotations

import json
import logging
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any, Literal

import anthropic
from pydantic import BaseModel, Field

from app.core.errors import UnavailableError

log = logging.getLogger("emily.claude")


class TutorTurnOutput(BaseModel):
    """Schema Claude must answer in."""

    reply: str = Field(description="What Emily says, plain spoken words.")
    intent: Literal["explain", "hint", "check", "encourage", "redirect", "smalltalk"]
    mood: Literal[
        "Talking", "Idle", "Celebration", "Confident", "Wink", "Vsign",
        "Sagura", "Idea", "Happy", "Funny", "Curious",
    ] = Field(description="Emily's face while she says it.")
    asks_back: bool = Field(description="True if the reply ends with a question to the learner.")


class GradedAnswer(BaseModel):
    id: str = Field(description="The question id, exactly as given.")
    met: list[str] = Field(description="Ids of the checklist points the answer covers.")
    feedback: str = Field(description="One or two short sentences to the learner.")


class ExamGradeOutput(BaseModel):
    """Schema for grading the written answers of the final exam."""

    items: list[GradedAnswer]
    summary: str = Field(description="What Emily says at the end, at most 3 short spoken sentences.")
    mood: Literal[
        "Talking", "Idle", "Celebration", "Confident", "Wink", "Vsign",
        "Sagura", "Idea", "Happy", "Funny", "Curious",
    ]


@dataclass
class SearchResult:
    """What a web-search call found: Claude's notes and every result page it saw."""

    text: str = ""
    candidates: list[dict[str, str]] = field(default_factory=list)  # {url, title, page_age}
    searches: int = 0


class ClaudeClient:
    def __init__(self, api_key: str | None, *, model: str, effort: str, max_tokens: int) -> None:
        self._client = anthropic.Anthropic(api_key=api_key, max_retries=1, timeout=40.0) if api_key else None
        self.model = model
        self._effort = effort
        self._max_tokens = max_tokens

    @property
    def configured(self) -> bool:
        return self._client is not None

    def tutor_turn(self, stable: str, volatile: str, messages: list[dict[str, str]]) -> TutorTurnOutput | None:
        """Claude's next turn, or None when it declined or returned nothing usable."""
        system = [{"type": "text", "text": stable, "cache_control": {"type": "ephemeral"}}]
        if volatile:
            system.append({"type": "text", "text": volatile})
        return self._parse(system, messages, TutorTurnOutput, "tutor")

    def grade_exam(self, rules_and_lesson: str, exam: str) -> ExamGradeOutput | None:
        """Checks the written exam answers against their checklists. None when it declined."""
        system = [{"type": "text", "text": rules_and_lesson, "cache_control": {"type": "ephemeral"}}]
        return self._parse(system, [{"role": "user", "content": exam}], ExamGradeOutput, "exam",
                           max_tokens=max(self._max_tokens, 3000))

    def structured(self, system: str, messages: list[dict[str, str]], output: type[BaseModel], label: str, *,
                   max_tokens: int, effort: str | None = None, timeout: float = 300.0) -> BaseModel | None:
        """Any structured call (lesson builder). The system prompt is cached; None when Claude declined."""
        blocks = [{"type": "text", "text": system, "cache_control": {"type": "ephemeral"}}]
        return self._parse(blocks, messages, output, label, max_tokens=max_tokens, effort=effort, timeout=timeout)

    def structured_json(self, system: str, messages: list[dict[str, str]], schema: dict[str, Any], label: str, *,
                        max_tokens: int, effort: str | None = None, timeout: float = 300.0) -> dict[str, Any] | None:
        """Like structured(), for a ready JSON schema (the practice generator's tool schema)."""
        blocks = [{"type": "text", "text": system, "cache_control": {"type": "ephemeral"}}]
        response = self._call(lambda client: client.messages.create(
            model=self.model, max_tokens=max_tokens, system=blocks, messages=messages,
            output_config={"effort": effort or self._effort,
                           "format": {"type": "json_schema", "schema": strict_schema(schema)}},
            timeout=timeout,
        ), label)
        if response is None:
            return None
        text = next((b.text for b in response.content if b.type == "text"), "")
        try:
            data = json.loads(text)
        except json.JSONDecodeError:
            log.warning("claude %s: answer was not JSON", label)
            return None
        return data if isinstance(data, dict) else None

    def search(self, system: str, messages: list[dict[str, Any]], label: str, *, max_uses: int = 6,
               max_tokens: int = 4000, timeout: float = 180.0) -> SearchResult:
        """Lets Claude search the web (server tool) and returns its notes plus every result it saw.

        Search runs `direct` (no dynamic filtering), so the result pages come back as plain
        web_search_tool_result blocks we can collect. A long search pauses (`pause_turn`); we resume it.
        No user_location: the API refuses some countries (Kenya), so the prompt names the country instead.
        """
        tool: dict[str, Any] = {"type": "web_search_20260318", "name": "web_search", "max_uses": max_uses,
                                "allowed_callers": ["direct"]}
        blocks = [{"type": "text", "text": system, "cache_control": {"type": "ephemeral"}}]
        history = list(messages)
        result = SearchResult()
        seen: set[str] = set()
        for _ in range(3):
            response = self._call(lambda client: client.messages.create(
                model=self.model, max_tokens=max_tokens, system=blocks, messages=history, tools=[tool],
                output_config={"effort": "low"}, timeout=timeout,
            ), label)
            if response is None:
                break
            server = getattr(response.usage, "server_tool_use", None)
            result.searches += int(getattr(server, "web_search_requests", 0) or 0)
            for block in response.content:
                if block.type == "text":
                    result.text += block.text
                elif block.type == "web_search_tool_result" and isinstance(block.content, list):
                    for hit in block.content:
                        url = getattr(hit, "url", "")
                        if url and url not in seen:
                            seen.add(url)
                            result.candidates.append({"url": url, "title": getattr(hit, "title", "") or "",
                                                      "page_age": getattr(hit, "page_age", "") or ""})
            if response.stop_reason != "pause_turn":
                break
            history = [*history, {"role": "assistant", "content": response.content}]
        log.info("claude %s: %s web searches, %s result pages", label, result.searches, len(result.candidates))
        return result

    def _parse(self, system: list[dict], messages: list[dict[str, str]], output: type[BaseModel], label: str,
               max_tokens: int | None = None, effort: str | None = None, timeout: float | None = None):
        response = self._call(lambda client: client.messages.parse(
            model=self.model,
            max_tokens=max_tokens or self._max_tokens,
            output_config={"effort": effort or self._effort},
            output_format=output,
            system=system,
            messages=messages,
            **({"timeout": timeout} if timeout else {}),
        ), label)
        return response.parsed_output if response is not None else None

    def _call(self, send: Callable[[anthropic.Anthropic], Any], label: str) -> Any:
        """Sends one request; maps API errors to UnavailableError; None on refusal or cut-off answer."""
        if self._client is None:
            raise UnavailableError("The AI is not configured on this server.", code="ai_unconfigured")
        try:
            response = send(self._client)
        except anthropic.RateLimitError as exc:
            raise UnavailableError("Emily is busy right now. Please try again in a minute.", code="ai_busy") from exc
        except anthropic.APIConnectionError as exc:
            raise UnavailableError("Emily cannot reach the AI. Check the internet connection.", code="ai_offline") from exc
        except anthropic.APIStatusError as exc:
            log.error("Claude error %s: %s", exc.status_code, exc.message)
            raise UnavailableError("The AI had a problem. Please try again.", code="ai_error") from exc

        usage = response.usage
        log.info("claude %s: in=%s cached=%s out=%s stop=%s", label, usage.input_tokens,
                 getattr(usage, "cache_read_input_tokens", 0), usage.output_tokens, response.stop_reason)
        if response.stop_reason in ("refusal", "max_tokens"):
            return None
        return response


def strict_schema(schema: dict[str, Any]) -> dict[str, Any]:
    """Structured outputs need `additionalProperties: false` on every object; adds it recursively."""
    if isinstance(schema, dict):
        out = {k: strict_schema(v) for k, v in schema.items()}
        if out.get("type") == "object":
            out["additionalProperties"] = False
        return out
    if isinstance(schema, list):
        return [strict_schema(v) for v in schema]
    return schema
