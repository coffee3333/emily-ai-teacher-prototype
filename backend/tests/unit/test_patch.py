"""Unit tests for the safe JSON Patch engine in app.services.builder.patch."""

from __future__ import annotations

import copy
from typing import Any

import pytest

from app.services.builder.patch import MAX_OPS, PatchError, PatchOp, apply_patch


def _sample_lesson() -> dict[str, Any]:
    return {
        "title": "Intro to Fractions",
        "meta": {"grade": 4, "tags": ["math", "numbers"]},
        "beats": [
            {"id": "b1", "say": "Hello class!"},
            {"id": "b2", "say": "Half of a pizza is 1/2."},
            {"id": "b3", "say": "Let's practice."},
        ],
        "a/b": "slash-key",
        "c~d": "tilde-key",
        "~1literal": "tilde-one-key",
    }


def test_replace_in_dict_and_list() -> None:
    doc = _sample_lesson()
    result = apply_patch(
        doc,
        [
            PatchOp(op="replace", path="/title", value="Understanding Fractions"),
            {"op": "replace", "path": "/beats/2/say", "value": "Time for a quiz!"},
        ],
    )

    assert result["title"] == "Understanding Fractions"
    assert result["beats"][2]["say"] == "Time for a quiz!"


def test_add_key_in_dict_creates_and_overwrites() -> None:
    doc = _sample_lesson()
    result = apply_patch(
        doc,
        [
            PatchOp(op="add", path="/summary", value="Short recap"),
            {"op": "add", "path": "/meta/grade", "value": 5},
        ],
    )

    assert result["summary"] == "Short recap"
    assert result["meta"]["grade"] == 5


def test_insert_in_list_at_index_and_append_with_dash() -> None:
    doc = _sample_lesson()
    result = apply_patch(
        doc,
        [
            PatchOp(op="add", path="/beats/0", value={"id": "b0", "say": "Welcome!"}),
            PatchOp(op="add", path="/beats/4", value={"id": "b4", "say": "At end via len"}),
            {"op": "add", "path": "/beats/-", "value": {"id": "b5", "say": "Appended with dash"}},
        ],
    )

    assert [beat["id"] for beat in result["beats"]] == ["b0", "b1", "b2", "b3", "b4", "b5"]


def test_remove_from_list_and_dict() -> None:
    doc = _sample_lesson()
    result = apply_patch(
        doc,
        [
            PatchOp(op="remove", path="/beats/1"),
            {"op": "remove", "path": "/meta/grade"},
        ],
    )

    assert [beat["id"] for beat in result["beats"]] == ["b1", "b3"]
    assert "grade" not in result["meta"]


def test_json_pointer_tilde_and_slash_escapes() -> None:
    doc = _sample_lesson()
    result = apply_patch(
        doc,
        [
            PatchOp(op="replace", path="/a~1b", value="updated-slash"),
            PatchOp(op="replace", path="/c~0d", value="updated-tilde"),
            PatchOp(op="replace", path="/~01literal", value="updated-tilde-one"),
            PatchOp(op="add", path="/new~1key~0name", value=42),
        ],
    )

    assert result["a/b"] == "updated-slash"
    assert result["c~d"] == "updated-tilde"
    assert result["~1literal"] == "updated-tilde-one"
    assert result["new/key~name"] == 42


@pytest.mark.parametrize(
    "bad_op",
    [
        PatchOp(op="replace", path="", value={"evil": True}),
        PatchOp(op="replace", path="title", value="No leading slash"),
        PatchOp(op="add", path="/missing_parent/child", value=1),
        PatchOp(op="replace", path="/beats/99/say", value="Out of range parent"),
        PatchOp(op="replace", path="/beats/3", value={"id": "b4", "say": "Out of range"}),
        PatchOp(op="add", path="/beats/4", value={"id": "b4", "say": "Out of range add"}),
        PatchOp(op="remove", path="/beats/3"),
        PatchOp(op="replace", path="/beats/01/say", value="Leading zero in parent"),
        PatchOp(op="replace", path="/beats/01", value={"id": "x", "say": "Leading zero"}),
        PatchOp(op="replace", path="/nonexistent", value="Missing key"),
        PatchOp(op="remove", path="/nonexistent"),
        {"op": "move", "path": "/title", "value": "Unknown op"},
        {"path": "/title", "value": "Missing op field"},
        {"op": "replace", "value": "Missing path field"},
        {"op": "replace", "path": "/title"},
        {"op": "add", "path": "/summary"},
    ],
)
def test_invalid_operations_raise_patch_error(bad_op: PatchOp | dict[str, Any]) -> None:
    doc = _sample_lesson()
    with pytest.raises(PatchError):
        apply_patch(doc, [bad_op])


def test_too_many_ops_raises_patch_error() -> None:
    doc = _sample_lesson()
    exact_limit_ops = [PatchOp(op="replace", path="/title", value=f"Title {i}") for i in range(MAX_OPS)]
    res = apply_patch(doc, exact_limit_ops)
    assert res["title"] == f"Title {MAX_OPS - 1}"

    too_many_ops = exact_limit_ops + [PatchOp(op="replace", path="/title", value="Overflow")]
    with pytest.raises(PatchError, match=str(MAX_OPS)):
        apply_patch(doc, too_many_ops)


def test_input_dict_unchanged_after_success_and_after_error() -> None:
    doc = _sample_lesson()
    snapshot = copy.deepcopy(doc)

    result = apply_patch(
        doc,
        [
            PatchOp(op="replace", path="/title", value="Changed"),
            PatchOp(op="add", path="/beats/-", value={"id": "b4", "say": "Added"}),
            PatchOp(op="remove", path="/meta/tags/0"),
        ],
    )
    assert result != doc
    assert doc == snapshot

    with pytest.raises(PatchError):
        apply_patch(
            doc,
            [
                PatchOp(op="replace", path="/title", value="Mutated before failure"),
                PatchOp(op="replace", path="/beats/0/say", value="Also mutated"),
                PatchOp(op="replace", path="/does_not_exist", value="Boom"),
            ],
        )
    assert doc == snapshot


def test_validate_callback_success_and_error_becomes_patch_error() -> None:
    doc = _sample_lesson()
    snapshot = copy.deepcopy(doc)

    validated_titles: list[str] = []

    def passing_validator(candidate: dict[str, Any]) -> None:
        validated_titles.append(candidate["title"])

    valid_res = apply_patch(
        doc,
        [PatchOp(op="replace", path="/title", value="Validated Title")],
        validate=passing_validator,
    )
    assert valid_res["title"] == "Validated Title"
    assert validated_titles == ["Validated Title"]
    assert doc == snapshot

    def failing_validator(candidate: dict[str, Any]) -> None:
        if not candidate.get("beats"):
            raise RuntimeError("at least one beat is required")

    output: dict[str, Any] | None = None
    with pytest.raises(PatchError, match="The edited lesson is not valid: at least one beat is required") as exc_info:
        output = apply_patch(
            doc,
            [
                PatchOp(op="remove", path="/beats/2"),
                PatchOp(op="remove", path="/beats/1"),
                PatchOp(op="remove", path="/beats/0"),
            ],
            validate=failing_validator,
        )

    assert output is None
    assert isinstance(exc_info.value.__cause__, RuntimeError)
    assert doc == snapshot
