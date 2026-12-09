"""Small, safe JSON Patch engine (subset of RFC 6902) for lesson draft edits."""

from __future__ import annotations

import copy
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from itertools import islice
from typing import Any, Literal

MAX_OPS = 30

_VALID_OPS: frozenset[str] = frozenset({"replace", "add", "remove"})


class PatchError(ValueError):
    """Raised when a JSON patch is malformed, unsafe, or fails validation."""


@dataclass(frozen=True)
class PatchOp:
    """Single JSON Patch operation targeting an RFC 6901 JSON Pointer path."""

    op: Literal["replace", "add", "remove"]
    path: str
    value: Any = None


def _unescape_token(token: str) -> str:
    """Decode an RFC 6901 reference token (~1 -> /, then ~0 -> ~)."""
    return token.replace("~1", "/").replace("~0", "~")


def _parse_pointer(path: str) -> list[str]:
    """Parse an RFC 6901 JSON Pointer into unescaped path segments."""
    if path == "":
        raise PatchError("Empty patch path (whole-document replacement) is not allowed.")
    if not path.startswith("/"):
        raise PatchError(f"Patch path must start with '/': {path!r}.")
    return [_unescape_token(part) for part in path.split("/")[1:]]


def _parse_list_index(token: str) -> int:
    """Parse a plain non-negative integer list index without leading zeros."""
    if not (token.isascii() and token.isdigit() and (token == "0" or not token.startswith("0"))):
        raise PatchError(f"Invalid list index {token!r}: expected a non-negative integer without leading zeros.")
    return int(token)


def _normalize_op(raw: PatchOp | Mapping[str, Any]) -> PatchOp:
    """Validate and convert an operation object or mapping into a PatchOp."""
    if isinstance(raw, PatchOp):
        if not isinstance(raw.op, str) or raw.op not in _VALID_OPS:
            raise PatchError(f"Unknown patch operation: {raw.op!r}.")
        if not isinstance(raw.path, str):
            raise PatchError("Patch operation 'path' must be a string.")
        return raw

    if isinstance(raw, Mapping):
        if "op" not in raw or "path" not in raw:
            raise PatchError("Patch operation mapping must include 'op' and 'path'.")
        op = raw["op"]
        path = raw["path"]
        if not isinstance(op, str) or op not in _VALID_OPS:
            raise PatchError(f"Unknown patch operation: {op!r}.")
        if not isinstance(path, str):
            raise PatchError("Patch operation 'path' must be a string.")
        if op in ("replace", "add") and "value" not in raw:
            raise PatchError(f"Patch operation '{op}' must include a 'value' field.")
        return PatchOp(op=op, path=path, value=raw.get("value"))  # type: ignore[arg-type]

    raise PatchError(f"Invalid patch operation: expected PatchOp or mapping, got {type(raw).__name__}.")


def _resolve_parent(root: dict[str, Any], parent_tokens: list[str]) -> dict[str, Any] | list[Any]:
    """Walk existing intermediate containers; never create missing parents."""
    current: Any = root
    for token in parent_tokens:
        if isinstance(current, dict):
            if token not in current:
                raise PatchError(f"Missing parent key {token!r} along patch path.")
            current = current[token]
        elif isinstance(current, list):
            idx = _parse_list_index(token)
            if idx >= len(current):
                raise PatchError(f"Parent list index {idx} is out of range (length {len(current)}).")
            current = current[idx]
        else:
            raise PatchError(f"Cannot traverse through non-container value of type {type(current).__name__}.")

    if not isinstance(current, (dict, list)):
        raise PatchError(f"Target parent must be a dict or list, got {type(current).__name__}.")
    return current


def _apply_single_op(root: dict[str, Any], patch_op: PatchOp) -> None:
    """Mutate `root` in place according to a single validated PatchOp."""
    tokens = _parse_pointer(patch_op.path)
    parent = _resolve_parent(root, tokens[:-1])
    target = tokens[-1]

    if isinstance(parent, dict):
        if patch_op.op == "replace":
            if target not in parent:
                raise PatchError(f"Cannot replace missing key {target!r}.")
            parent[target] = copy.deepcopy(patch_op.value)
        elif patch_op.op == "add":
            parent[target] = copy.deepcopy(patch_op.value)
        elif patch_op.op == "remove":
            if target not in parent:
                raise PatchError(f"Cannot remove missing key {target!r}.")
            del parent[target]
        return

    # parent is a list
    if patch_op.op == "replace":
        idx = _parse_list_index(target)
        if idx >= len(parent):
            raise PatchError(f"List index {idx} is out of range for replace (length {len(parent)}).")
        parent[idx] = copy.deepcopy(patch_op.value)
    elif patch_op.op == "add":
        if target == "-":
            parent.append(copy.deepcopy(patch_op.value))
        else:
            idx = _parse_list_index(target)
            if idx > len(parent):
                raise PatchError(f"List index {idx} is out of range for add (length {len(parent)}).")
            parent.insert(idx, copy.deepcopy(patch_op.value))
    elif patch_op.op == "remove":
        idx = _parse_list_index(target)
        if idx >= len(parent):
            raise PatchError(f"List index {idx} is out of range for remove (length {len(parent)}).")
        del parent[idx]


def apply_patch(
    doc: dict,
    ops: Sequence[PatchOp | Mapping[str, Any]],
    validate: Callable[[dict], Any] | None = None,
) -> dict:
    """Apply a sequence of patch operations to a deep copy of `doc` and optionally validate it."""
    if not isinstance(doc, dict):
        raise PatchError("Target document must be a dict.")

    bounded_ops = list(islice(ops, MAX_OPS + 1))
    if len(bounded_ops) > MAX_OPS:
        raise PatchError(f"Too many patch operations: maximum allowed is {MAX_OPS}.")

    normalized_ops = [_normalize_op(raw_op) for raw_op in bounded_ops]
    working = copy.deepcopy(doc)

    for patch_op in normalized_ops:
        _apply_single_op(working, patch_op)

    if validate is not None:
        try:
            validate(working)
        except Exception as exc:
            raise PatchError(f"The edited lesson is not valid: {exc}") from exc

    return working
