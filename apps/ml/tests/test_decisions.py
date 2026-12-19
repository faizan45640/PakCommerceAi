"""Unit tests for the Gemini Decisions API confirmation helper."""

from __future__ import annotations

from types import SimpleNamespace
from typing import Any

import pytest
from app.decisions import (
    ConfirmationDecision,
    decide_confirmation,
    is_confident_cancel,
    is_confident_yes,
)


class _FakeDecisions:
    def __init__(self, answers: dict[str, Any] | None = None, error: Exception | None = None):
        self._answers = answers
        self._error = error

    async def create(self, **_: Any) -> Any:
        if self._error is not None:
            raise self._error
        return SimpleNamespace(answers=self._answers)


def _fake_client(
    choice: str,
    choice_prob: float,
    edit_prob: float,
    confidence: float = 0.98,
) -> Any:
    answers = {
        "confirm_kind": SimpleNamespace(
            choice=choice,
            confidence=confidence,
            probabilities={choice: choice_prob},
        ),
        "has_edit_or_discount": SimpleNamespace(noul=edit_prob, confidence=0.98),
    }
    return SimpleNamespace(aio=SimpleNamespace(decisions=_FakeDecisions(answers=answers)))


@pytest.mark.anyio
async def test_ha_krdo_order_confirm_is_confident_yes() -> None:
    d = await decide_confirmation(
        "Ha krdo order confirm",
        last_assistant_message="Total Rs 11150 COD. Order place kar doon?",
        stage="summary",
        client=_fake_client("unconditional_yes", 0.99, 0.01),
    )
    assert is_confident_yes(d)
    assert not is_confident_cancel(d)


@pytest.mark.anyio
async def test_haggle_or_modify_is_blocked() -> None:
    d = await decide_confirmation(
        "Ha krdo lekin 10,000 mein final kar dein",
        stage="summary",
        client=_fake_client("modify_or_haggle", 0.98, 0.99),
    )
    assert not is_confident_yes(d)


@pytest.mark.anyio
async def test_yes_label_with_high_edit_prob_is_blocked() -> None:
    d = ConfirmationDecision(
        kind="unconditional_yes", confirm_prob=0.92, edit_prob=0.35, confidence=0.92
    )
    assert not is_confident_yes(d)


@pytest.mark.anyio
async def test_ambiguous_is_blocked() -> None:
    d = await decide_confirmation(
        "Acha dekhta hoon",
        stage="draft",
        client=_fake_client("ambiguous", 0.97, 0.01),
    )
    assert not is_confident_yes(d)
    assert not is_confident_cancel(d)


@pytest.mark.anyio
async def test_confident_cancel() -> None:
    d = await decide_confirmation(
        "nahi rehne dein ab nahi chahiye",
        stage="draft",
        client=_fake_client("cancel", 0.97, 0.02, confidence=0.97),
    )
    assert is_confident_cancel(d)
    assert not is_confident_yes(d)


@pytest.mark.anyio
async def test_missing_key_and_errors_return_none(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.delenv("GOOGLE_GENERATIVE_AI_API_KEY", raising=False)
    assert await decide_confirmation("Ha krdo") is None

    err_client = SimpleNamespace(
        aio=SimpleNamespace(decisions=_FakeDecisions(error=RuntimeError("boom")))
    )
    assert await decide_confirmation("Ha krdo", client=err_client) is None
