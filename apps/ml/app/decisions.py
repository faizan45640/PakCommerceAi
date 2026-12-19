"""Gemini Decisions API helper for calibrated Pakistani-language confirmation checks.

Zero output tokens, ~350-500ms latency. Used as a *signal* alongside deterministic
code/DB gates — never as a substitute for server-side validation.
Falls back cleanly (returns None) when no Gemini key is configured or on any error.
"""

from __future__ import annotations

import logging
import os
from dataclasses import dataclass
from typing import Any, Literal

log = logging.getLogger("agent.decisions")

ConfirmKind = Literal["unconditional_yes", "cancel", "modify_or_haggle", "question", "ambiguous"]

DEFAULT_DECISIONS_MODEL = "gemini-decision-2"
CONFIRM_PROB_THRESHOLD = 0.85
MAX_EDIT_PROB_FOR_YES = 0.20
CANCEL_CONFIDENCE_THRESHOLD = 0.85

_CONFIRM_CRITERIA: dict[str, str] = {
    "unconditional_yes": (
        "Unambiguously confirms or accepts placing/confirming the order as-is with no changes, "
        "discount requests, or conditions (including English, Urdu script, Roman Urdu such as "
        "'G', 'ji', 'haan', 'ha krdo order confirm', 'bilkul bhej dein', or 👍)."
    ),
    "cancel": "Cancels, rejects, or says no to the order.",
    "modify_or_haggle": (
        "Requests any change to quantity, item, variant, city, address, price, delivery terms, "
        "or asks for a discount."
    ),
    "question": "Asks a question before deciding.",
    "ambiguous": "Hesitant, vague, or deferring (e.g. 'acha', 'hmm', 'dekhta hoon', 'baad mein').",
}


@dataclass(frozen=True)
class ConfirmationDecision:
    kind: str
    confirm_prob: float
    edit_prob: float
    confidence: float


def is_confident_yes(decision: ConfirmationDecision | None) -> bool:
    return bool(
        decision
        and decision.kind == "unconditional_yes"
        and decision.confirm_prob >= CONFIRM_PROB_THRESHOLD
        and decision.edit_prob < MAX_EDIT_PROB_FOR_YES
    )


def is_confident_cancel(decision: ConfirmationDecision | None) -> bool:
    return bool(
        decision
        and decision.kind == "cancel"
        and decision.confidence >= CANCEL_CONFIDENCE_THRESHOLD
    )


def _api_key() -> str:
    return (
        os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_GENERATIVE_AI_API_KEY") or ""
    ).strip()


def _build_client(api_key: str) -> Any:
    from google import genai

    return genai.Client(api_key=api_key, http_options={"api_version": "v1beta"})


async def decide_confirmation(
    body: str,
    *,
    last_assistant_message: str = "",
    stage: Literal["summary", "draft"] = "summary",
    client: Any | None = None,
) -> ConfirmationDecision | None:
    """Evaluates whether a buyer message is an unconditional yes/cancel to a summary or draft."""
    if client is None:
        key = _api_key()
        if not key:
            return None
        try:
            client = _build_client(key)
        except Exception as exc:  # noqa: BLE001 - fail safe to regex fallback
            log.warning("decisions client init failed: %s", type(exc).__name__)
            return None

    stage_label = "order summary" if stage == "summary" else "draft order awaiting final HAAN"
    context = (
        f"Assistant ({stage_label}): {last_assistant_message}\nBuyer: {body}"
        if last_assistant_message
        else f"Stage: {stage_label}\nBuyer: {body}"
    )
    model = os.environ.get("DECISIONS_MODEL", DEFAULT_DECISIONS_MODEL).strip() or (
        DEFAULT_DECISIONS_MODEL
    )

    try:
        response = await client.aio.decisions.create(
            model=model,
            input=context,
            questions={
                "confirm_kind": {
                    "type": "choice",
                    "instructions": (
                        f"Classify how the buyer (in English, Urdu, or Roman Urdu) is responding "
                        f"to the {stage_label}."
                    ),
                    "criteria": _CONFIRM_CRITERIA,
                },
                "has_edit_or_discount": {
                    "type": "noul",
                    "instructions": (
                        "Does the buyer ask to change quantity, item, size, address, price, "
                        "delivery terms, or ask for a discount?"
                    ),
                },
            },
        )
        ck = response.answers["confirm_kind"]
        ed = response.answers["has_edit_or_discount"]
        probs = ck.probabilities or {}
        choice = str(ck.choice)
        return ConfirmationDecision(
            kind=choice,
            confirm_prob=float(probs.get("unconditional_yes", 0.0)),
            edit_prob=float(ed.noul),
            confidence=float(ck.confidence),
        )
    except Exception as exc:  # noqa: BLE001 - fail safe to regex fallback
        log.warning("decisions API failed: %s", type(exc).__name__)
        return None
