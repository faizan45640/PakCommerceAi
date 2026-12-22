"""Unit tests for the Gemini Decisions API confirmation helper."""

from __future__ import annotations

from types import SimpleNamespace
from typing import Any

import pytest
from app.decisions import (
    FRUSTRATION_THRESHOLD,
    ConfirmationDecision,
    ReplyAudit,
    audit_reply,
    decide_confirmation,
    decide_turn,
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


@pytest.mark.anyio
async def test_decide_turn_batched_with_confirmation() -> None:
    answers = {
        "intent": SimpleNamespace(choice="order_confirm", confidence=0.96, probabilities={}),
        "language": SimpleNamespace(choice="roman_ur", confidence=0.99, probabilities={}),
        "buyer_frustrated": SimpleNamespace(noul=0.02, confidence=0.98),
        "confirm_kind": SimpleNamespace(
            choice="unconditional_yes",
            confidence=0.99,
            probabilities={"unconditional_yes": 0.99},
        ),
        "has_edit_or_discount": SimpleNamespace(noul=0.01, confidence=0.99),
    }
    client = SimpleNamespace(aio=SimpleNamespace(decisions=_FakeDecisions(answers=answers)))
    d = await decide_turn("Ha krdo order confirm", stage="summary", client=client)
    assert d is not None
    assert d.intent == "order_confirm"
    assert d.language == "roman_ur"
    assert d.frustrated_prob < FRUSTRATION_THRESHOLD
    assert is_confident_yes(d.confirmation)


@pytest.mark.anyio
async def test_decide_turn_detects_frustrated_buyer() -> None:
    answers = {
        "intent": SimpleNamespace(choice="other", confidence=0.60, probabilities={}),
        "language": SimpleNamespace(choice="roman_ur", confidence=0.95, probabilities={}),
        "buyer_frustrated": SimpleNamespace(noul=0.94, confidence=0.96),
    }
    client = SimpleNamespace(aio=SimpleNamespace(decisions=_FakeDecisions(answers=answers)))
    d = await decide_turn("2 din se reply nahi kar rahe, bekaar service!", client=client)
    assert d is not None
    assert d.frustrated_prob >= FRUSTRATION_THRESHOLD
    assert d.confirmation is None


@pytest.mark.anyio
async def test_decide_turn_missing_key_falls_back(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.delenv("GOOGLE_GENERATIVE_AI_API_KEY", raising=False)
    assert await decide_turn("hello") is None


@pytest.mark.anyio
async def test_audit_reply_violations_and_hard_flags() -> None:
    clean = ReplyAudit(0.02, 0.01, 0.01, 0.05)
    assert clean.violations == []
    assert not clean.has_hard_violation

    persona_only = ReplyAudit(0.02, 0.05, 0.91, 0.88)
    assert len(persona_only.violations) == 2
    assert not persona_only.has_hard_violation

    answers = {
        "invented_price_or_discount": SimpleNamespace(noul=0.92, confidence=0.95),
        "promised_unverified_policy": SimpleNamespace(noul=0.05, confidence=0.95),
        "leaked_raw_stock_bucket": SimpleNamespace(noul=0.01, confidence=0.99),
        "broke_human_persona": SimpleNamespace(noul=0.02, confidence=0.98),
    }
    client = SimpleNamespace(aio=SimpleNamespace(decisions=_FakeDecisions(answers=answers)))
    res = await audit_reply("Aapko 50% discount de diya!", client=client)
    assert res is not None
    assert res.has_hard_violation
    assert len(res.violations) == 1


@pytest.mark.anyio
async def test_audit_reply_error_returns_none() -> None:
    err_client = SimpleNamespace(
        aio=SimpleNamespace(decisions=_FakeDecisions(error=RuntimeError("timeout")))
    )
    assert await audit_reply("Salam!", client=err_client) is None


@pytest.mark.anyio
async def test_decide_address_specificity_accepts_and_rejects() -> None:
    from app.decisions import decide_address_specificity

    ok_client = SimpleNamespace(
        aio=SimpleNamespace(
            decisions=_FakeDecisions(answers={"address_deliverable": SimpleNamespace(noul=0.92)})
        )
    )
    assert (
        await decide_address_specificity("UET KSK hostel", city="Lahore", client=ok_client) is True
    )

    vague_client = SimpleNamespace(
        aio=SimpleNamespace(
            decisions=_FakeDecisions(answers={"address_deliverable": SimpleNamespace(noul=0.18)})
        )
    )
    assert await decide_address_specificity("Gulberg", city="Lahore", client=vague_client) is False

    err_client = SimpleNamespace(
        aio=SimpleNamespace(decisions=_FakeDecisions(error=RuntimeError("boom")))
    )
    assert (
        await decide_address_specificity("Chak 45 GB", city="Faisalabad", client=err_client) is None
    )
