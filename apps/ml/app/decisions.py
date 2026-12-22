"""Gemini Decisions API helpers for fast, calibrated, zero-output-token checks.

Three entry points:
- `decide_turn`: single batched call (~350ms) classifying intent, language,
  buyer frustration, and (when a summary or draft is active) order confirmation.
- `audit_reply`: single batched post-reply check for hallucinated prices/discounts,
  unverified policies, leaked raw stock buckets, and broken human persona.
- `decide_confirmation`: standalone confirmation check (kept for direct callers/tests).

All helpers are *signals* alongside deterministic code/DB gates — never a substitute
for server-side validation. Every helper returns None when no Gemini key is set or
on any error so the existing LLM classifier and regex guards always keep working.
"""

from __future__ import annotations

import logging
import os
from dataclasses import dataclass
from typing import Any, Literal

from app.intents import INTENTS

log = logging.getLogger("agent.decisions")

ConfirmKind = Literal["unconditional_yes", "cancel", "modify_or_haggle", "question", "ambiguous"]

DEFAULT_DECISIONS_MODEL = "gemini-decision-2"
CONFIRM_PROB_THRESHOLD = 0.85
MAX_EDIT_PROB_FOR_YES = 0.20
CANCEL_CONFIDENCE_THRESHOLD = 0.85
FRUSTRATION_THRESHOLD = 0.85
AUDIT_FLAG_THRESHOLD = 0.80
ADDRESS_SUFFICIENT_THRESHOLD = 0.70

_CONFIRM_CRITERIA: dict[str, str] = {
    "unconditional_yes": (
        "Unambiguously confirms or accepts placing/confirming the order as-is with no changes, "
        "discount requests, or conditions (including English, Urdu script, Roman Urdu such as "
        "'G', 'ji', 'haan', 'ha krdo order confirm', 'bilkul bhej dein', 'yeeess', or 👍). "
        "NEVER choose this for Punjabi/Urdu dismissals like 'jaan de', 'jaan deyi', 'jan de', "
        "'rehne do', 'rehn de', 'chhoro', 'chhodo', 'chad de', 'chaddo', or 'nahi chahiye'."
    ),
    "cancel": (
        "Cancels, rejects, drops, or says no to the order. Includes Punjabi/Urdu dismissals "
        "meaning 'leave it / forget it / let it go': 'jaan de', 'jaan deyi', 'jan de', "
        "'jan deyi', 'rehne do', 'rehn de', 'chhoro', 'chhodo', 'chad de', 'chaddo', "
        "'rhnay do', 'nahi chahiye', 'mat karo', 'cancel krdo'."
    ),
    "modify_or_haggle": (
        "Requests any change to quantity, item, variant, city, address, price, delivery terms, "
        "or asks for a discount."
    ),
    "question": "Asks a question before deciding.",
    "ambiguous": "Hesitant, vague, or deferring (e.g. 'acha', 'hmm', 'dekhta hoon', 'baad mein').",
}

_INTENT_CRITERIA: dict[str, str] = {name: spec.definition for name, spec in INTENTS.items()}

_LANGUAGE_CRITERIA: dict[str, str] = {
    "en": "Mostly English.",
    "ur": "Written in Urdu/Arabic script.",
    "roman_ur": "Urdu written in Latin/English letters (often mixed with English nouns).",
}


@dataclass(frozen=True)
class ConfirmationDecision:
    kind: str
    confirm_prob: float
    edit_prob: float
    confidence: float


@dataclass(frozen=True)
class TurnDecision:
    intent: str
    intent_confidence: float
    language: str
    frustrated_prob: float
    confirmation: ConfirmationDecision | None = None


@dataclass(frozen=True)
class ReplyAudit:
    invented_price_prob: float
    unverified_policy_prob: float
    leaked_bucket_prob: float
    broke_persona_prob: float

    @property
    def violations(self) -> list[str]:
        found: list[str] = []
        if self.invented_price_prob >= AUDIT_FLAG_THRESHOLD:
            found.append("Remove any invented price, total, or unauthorized discount.")
        if self.unverified_policy_prob >= AUDIT_FLAG_THRESHOLD:
            found.append(
                "Remove any delivery, return, exchange, or payment promise not in SELLER POLICY "
                "or tool output."
            )
        if self.leaked_bucket_prob >= AUDIT_FLAG_THRESHOLD:
            found.append(
                "Do not print raw stock buckets like '10+', '4-10', '1-3', or exact piece counts. "
                "Use natural Urdu/English phrasing."
            )
        if self.broke_persona_prob >= AUDIT_FLAG_THRESHOLD:
            found.append(
                "Speak as the shop's own staff in first person. Never say 'seller', 'AI', 'bot', "
                "'system', 'summary record', 'order draft', 'draft', '(haan/nahi)', or 'HAAN'. "
                "Say 'Order note ho gaya hai' instead."
            )
        return found

    @property
    def has_hard_violation(self) -> bool:
        return (
            self.invented_price_prob >= AUDIT_FLAG_THRESHOLD
            or self.unverified_policy_prob >= AUDIT_FLAG_THRESHOLD
        )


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


def _model_name() -> str:
    return (
        os.environ.get("DECISIONS_MODEL", DEFAULT_DECISIONS_MODEL).strip()
        or DEFAULT_DECISIONS_MODEL
    )


def _get_client(client: Any | None) -> Any | None:
    if client is not None:
        return client
    key = _api_key()
    if not key:
        return None
    try:
        from google import genai

        return genai.Client(api_key=key, http_options={"api_version": "v1beta"})
    except Exception as exc:  # noqa: BLE001 - fail safe to fallback
        log.warning("decisions client init failed: %s", type(exc).__name__)
        return None


def _parse_confirmation(answers: dict[str, Any]) -> ConfirmationDecision:
    ck = answers["confirm_kind"]
    ed = answers["has_edit_or_discount"]
    probs = ck.probabilities or {}
    return ConfirmationDecision(
        kind=str(ck.choice),
        confirm_prob=float(probs.get("unconditional_yes", 0.0)),
        edit_prob=float(ed.noul),
        confidence=float(ck.confidence),
    )


async def decide_turn(
    body: str,
    *,
    history: list[dict[str, str]] | None = None,
    pending_hint: str | None = None,
    stage: Literal["summary", "draft"] | None = None,
    client: Any | None = None,
) -> TurnDecision | None:
    """One batched Decisions API call for intent, language, frustration, and confirmation."""
    resolved = _get_client(client)
    if resolved is None:
        return None

    recent = (history or [])[-6:]
    chat_lines = "\n".join(f"{t['role']}: {t['content']}" for t in recent)
    context = (
        (f"Recent chat:\n{chat_lines}\n\n" if chat_lines else "")
        + (f"Order state: {pending_hint}\n\n" if pending_hint else "")
        + f"Latest buyer message:\n{body}"
    )

    questions: dict[str, Any] = {
        "intent": {
            "type": "choice",
            "instructions": (
                "Classify the latest WhatsApp message from a Pakistani buyer "
                "(English, Urdu script, or Roman Urdu, often informal or misspelled)."
            ),
            "criteria": _INTENT_CRITERIA,
        },
        "language": {
            "type": "choice",
            "instructions": "Identify the primary language/script of the latest buyer message.",
            "criteria": _LANGUAGE_CRITERIA,
        },
        "buyer_frustrated": {
            "type": "noul",
            "instructions": (
                "Is the buyer clearly angry, frustrated, complaining, accusing fraud, "
                "or threatening escalation (e.g. '2 din se reply nahi kar rahe', 'bekaar service')?"
            ),
        },
    }

    if stage is not None:
        stage_label = (
            "order summary" if stage == "summary" else "draft order awaiting final confirmation"
        )
        questions["confirm_kind"] = {
            "type": "choice",
            "instructions": f"How is the buyer responding to the {stage_label}?",
            "criteria": _CONFIRM_CRITERIA,
        }
        questions["has_edit_or_discount"] = {
            "type": "noul",
            "instructions": (
                "Does the buyer ask to change quantity, item, size, address, price, "
                "delivery terms, or ask for a discount?"
            ),
        }

    try:
        response = await resolved.aio.decisions.create(
            model=_model_name(),
            input=context,
            questions=questions,
        )
        ans = response.answers
        intent_ans = ans["intent"]
        lang_ans = ans["language"]
        frust_ans = ans["buyer_frustrated"]
        intent_choice = str(intent_ans.choice)
        if intent_choice not in INTENTS:
            return None
        lang_choice = str(lang_ans.choice)
        if lang_choice not in _LANGUAGE_CRITERIA:
            lang_choice = "en"
        confirmation = _parse_confirmation(ans) if stage is not None else None
        return TurnDecision(
            intent=intent_choice,
            intent_confidence=float(intent_ans.confidence),
            language=lang_choice,
            frustrated_prob=float(frust_ans.noul),
            confirmation=confirmation,
        )
    except Exception as exc:  # noqa: BLE001 - fail safe to LLM classifier fallback
        log.warning("decisions turn call failed: %s", type(exc).__name__)
        return None


async def audit_reply(
    draft_reply: str,
    *,
    policy_text: str | None = None,
    tool_outputs_summary: str = "",
    client: Any | None = None,
) -> ReplyAudit | None:
    """One batched post-reply check for factual/policy safety and human shopkeeper voice."""
    resolved = _get_client(client)
    if resolved is None or not draft_reply.strip():
        return None

    policy_block = policy_text.strip() if policy_text and policy_text.strip() else "(none)"
    context = (
        f"SELLER POLICY:\n{policy_block}\n\n"
        f"TOOL OUTPUTS:\n{tool_outputs_summary or '(none)'}\n\n"
        f"DRAFT REPLY TO BUYER:\n{draft_reply}"
    )

    try:
        response = await resolved.aio.decisions.create(
            model=_model_name(),
            input=context,
            questions={
                "invented_price_or_discount": {
                    "type": "noul",
                    "instructions": (
                        "Does the draft reply invent a price, total, or APPROVE/GRANT a discount "
                        "not supported by TOOL OUTPUTS or SELLER POLICY? Saying 'no discount' or "
                        "'prices are fixed' is NOT a violation."
                    ),
                },
                "promised_unverified_policy": {
                    "type": "noul",
                    "instructions": (
                        "Does the draft reply falsely PROMISE delivery speed, free delivery, "
                        "returns, exchanges, refunds, or payment terms not supported by SELLER "
                        "POLICY or TOOL OUTPUTS? Politely SAYING something is NOT available "
                        "(e.g. 'free delivery nahi hai', 'next-day available nahi hai') or "
                        "saying the team will confirm is NOT a violation."
                    ),
                },
                "leaked_raw_stock_bucket": {
                    "type": "noul",
                    "instructions": (
                        "Does the draft reply print raw inventory bucket labels like '10+', "
                        "'4-10', '1-3', '(10+ pieces)', or invent an exact piece count?"
                    ),
                },
                "broke_human_persona": {
                    "type": "noul",
                    "instructions": (
                        "Does the draft reply refer to 'seller', 'AI', 'bot', or 'system' in the "
                        "third person, use internal phrases like 'summary record', 'order draft', "
                        "or 'draft', or use robotic prompts like '(haan/nahi)' or 'HAAN'?"
                    ),
                },
            },
        )
        ans = response.answers
        return ReplyAudit(
            invented_price_prob=float(ans["invented_price_or_discount"].noul),
            unverified_policy_prob=float(ans["promised_unverified_policy"].noul),
            leaked_bucket_prob=float(ans["leaked_raw_stock_bucket"].noul),
            broke_persona_prob=float(ans["broke_human_persona"].noul),
        )
    except Exception as exc:  # noqa: BLE001 - never block reply on auditor outage
        log.warning("decisions audit call failed: %s", type(exc).__name__)
        return None


async def decide_confirmation(
    body: str,
    *,
    last_assistant_message: str = "",
    stage: Literal["summary", "draft"] = "summary",
    client: Any | None = None,
) -> ConfirmationDecision | None:
    """Standalone confirmation check against a summary or draft."""
    resolved = _get_client(client)
    if resolved is None:
        return None

    stage_label = "order summary" if stage == "summary" else "draft order awaiting final HAAN"
    context = (
        f"Assistant ({stage_label}): {last_assistant_message}\nBuyer: {body}"
        if last_assistant_message
        else f"Stage: {stage_label}\nBuyer: {body}"
    )

    try:
        response = await resolved.aio.decisions.create(
            model=_model_name(),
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
        return _parse_confirmation(response.answers)
    except Exception as exc:  # noqa: BLE001 - fail safe to regex fallback
        log.warning("decisions API failed: %s", type(exc).__name__)
        return None


async def decide_address_specificity(
    address: str,
    *,
    city: str = "",
    client: Any | None = None,
) -> bool | None:
    """Ask Gemini Decisions if a Pakistani delivery address is specific enough for a courier.

    Returns True (sufficient), False (too vague), or None (unconfigured / error -> regex fallback).
    """
    if not address.strip():
        return None
    resolved = _get_client(client)
    if resolved is None:
        return None

    context = (
        f"City: {city.strip()}\nAddress: {address.strip()}" if city.strip() else address.strip()
    )
    try:
        response = await resolved.aio.decisions.create(
            model=_model_name(),
            input=context,
            questions={
                "address_deliverable": {
                    "type": "noul",
                    "instructions": (
                        "Is this address specific enough for a Pakistani courier (TCS, Leopards, "
                        "PostEx, Trax) to find and deliver a Cash-on-Delivery parcel (possibly "
                        "after calling the buyer)? Accept university/campus/hostel/department "
                        "names (e.g. 'UET KSK hostel', 'LUMS Campus', 'NUST H-12'), village/"
                        "chak/goth/basti/mauza/tehsil/pind names (e.g. 'Chak 45 GB', 'Kacha "
                        "Khuh', 'Village Kotli'), plazas/markets/mosques/landmarks, or street/"
                        "house/block/sector numbers (English, Urdu, or Roman Urdu). Reject vague "
                        "city-only, town-only, or placeholder inputs (e.g. 'Gulberg', 'Model "
                        "Town', 'Lahore', 'home', 'near park', 'same address')."
                    ),
                },
            },
        )
        prob = float(response.answers["address_deliverable"].noul)
        return prob >= ADDRESS_SUFFICIENT_THRESHOLD
    except Exception as exc:  # noqa: BLE001 - fail safe to regex fallback
        log.warning("decisions address call failed: %s", type(exc).__name__)
        return None
