/**
 * Pure model for compiling structured store-policy fields into the single
 * `sales_agent_settings.policy_text` string (and parsing them back cleanly).
 * No DB migration needed; unknown/legacy freeform text falls back to raw mode.
 */

export const PAYMENT_METHOD_OPTIONS = [
  { id: "cod", label: "Cash on Delivery (COD)" },
  { id: "bank_transfer", label: "Bank Transfer" },
  { id: "jazzcash", label: "JazzCash" },
  { id: "easypaisa", label: "EasyPaisa" },
  { id: "card", label: "Card" },
] as const;

export type PolicyPaymentMethod = (typeof PAYMENT_METHOD_OPTIONS)[number]["id"];

export interface PolicyBuilderValues {
  sameCityName: string;
  sameCityDays: string;
  otherCitiesDays: string;
  freeDeliveryAboveRs: string;
  expressAvailable: boolean;
  expressNote: string;
  returnsAccepted: boolean;
  returnWindowDays: string;
  exchangesAccepted: boolean;
  returnCondition: string;
  paymentMethods: PolicyPaymentMethod[];
  advanceNote: string;
  discountsNote: string;
  extraNotes: string;
}

export const DEFAULT_POLICY_BUILDER: PolicyBuilderValues = {
  sameCityName: "Lahore",
  sameCityDays: "2-3 days",
  otherCitiesDays: "4-6 days",
  freeDeliveryAboveRs: "",
  expressAvailable: false,
  expressNote: "",
  returnsAccepted: true,
  returnWindowDays: "7",
  exchangesAccepted: true,
  returnCondition: "unused and in original packaging",
  paymentMethods: ["cod", "bank_transfer", "jazzcash"],
  advanceNote: "",
  discountsNote: "Prices are fixed; no extra discounts unless announced.",
  extraNotes: "",
};

const PAYMENT_LABELS = new Map<string, PolicyPaymentMethod>(
  PAYMENT_METHOD_OPTIONS.map((opt) => [opt.label.toLowerCase(), opt.id]),
);

const LABEL_BY_ID: Record<PolicyPaymentMethod, string> = PAYMENT_METHOD_OPTIONS.reduce(
  (acc, opt) => ({ ...acc, [opt.id]: opt.label }),
  {} as Record<PolicyPaymentMethod, string>,
);

/** Compiles structured fields + flat shipping fee (in PKR rupees string) into readable AI policy text. */
export function compilePolicyText(values: PolicyBuilderValues, shippingRs: string): string {
  const lines: string[] = [];

  const deliveryParts: string[] = [];
  const city = values.sameCityName.trim();
  const cityDays = values.sameCityDays.trim();
  const otherDays = values.otherCitiesDays.trim();
  if (city && cityDays) deliveryParts.push(`${city}: ${cityDays}`);
  if (otherDays) deliveryParts.push(`Other cities: ${otherDays}`);

  const feeNum = Number(shippingRs);
  if (Number.isFinite(feeNum) && feeNum > 0) {
    deliveryParts.push(`Standard charges: Rs ${Math.round(feeNum)}`);
  } else if (Number.isFinite(feeNum) && feeNum === 0) {
    deliveryParts.push("Standard charges: Free delivery");
  }

  const freeAbove = values.freeDeliveryAboveRs.trim();
  if (freeAbove && Number(freeAbove) > 0) {
    deliveryParts.push(`Free delivery above Rs ${Math.round(Number(freeAbove))}`);
  }

  if (values.expressAvailable) {
    const note = values.expressNote.trim();
    deliveryParts.push(note ? `Express delivery: ${note}` : "Express / next-day delivery: Available");
  } else {
    deliveryParts.push("Express / next-day delivery: Not available");
  }

  if (deliveryParts.length > 0) {
    lines.push(`Delivery: ${deliveryParts.join(". ")}.`);
  }

  const returnParts: string[] = [];
  if (values.returnsAccepted) {
    const days = values.returnWindowDays.trim() || "7";
    returnParts.push(`Returns accepted within ${days} days`);
  } else {
    returnParts.push("No returns accepted");
  }
  if (values.exchangesAccepted) {
    const days = values.returnWindowDays.trim() || "7";
    returnParts.push(`Exchanges accepted within ${days} days`);
  } else {
    returnParts.push("No exchanges");
  }
  const condition = values.returnCondition.trim();
  if (condition && (values.returnsAccepted || values.exchangesAccepted)) {
    returnParts.push(`Condition: ${condition}`);
  }
  lines.push(`Returns: ${returnParts.join(". ")}.`);

  const paymentLabels = values.paymentMethods.map((id) => LABEL_BY_ID[id]);
  const paymentParts: string[] = [];
  if (paymentLabels.length > 0) {
    paymentParts.push(paymentLabels.join(", "));
  }
  const advance = values.advanceNote.trim();
  if (advance) {
    paymentParts.push(`Advance: ${advance}`);
  }
  if (paymentParts.length > 0) {
    lines.push(`Payment: ${paymentParts.join(". ")}.`);
  }

  const discounts = values.discountsNote.trim();
  if (discounts) {
    lines.push(`Discounts: ${discounts}`);
  }

  const extra = values.extraNotes.trim();
  if (extra) {
    lines.push(`Notes: ${extra}`);
  }

  return lines.join("\n");
}

function parseDeliveryLine(line: string, out: PolicyBuilderValues) {
  const body = line.replace(/^Delivery:\s*/i, "").replace(/\.$/, "");
  const parts = body.split(/\.\s+/).map((p) => p.trim()).filter(Boolean);
  for (const part of parts) {
    if (/^Other cities:/i.test(part)) {
      out.otherCitiesDays = part.replace(/^Other cities:\s*/i, "");
    } else if (/^Free delivery above Rs\s+/i.test(part)) {
      out.freeDeliveryAboveRs = part.replace(/^Free delivery above Rs\s+/i, "").replace(/[^\d]/g, "");
    } else if (/^Express\s*(?:\/\s*next-day)?\s*delivery:\s*/i.test(part)) {
      const val = part.replace(/^Express\s*(?:\/\s*next-day)?\s*delivery:\s*/i, "");
      if (/^not available$/i.test(val)) {
        out.expressAvailable = false;
        out.expressNote = "";
      } else {
        out.expressAvailable = true;
        out.expressNote = /^available$/i.test(val) ? "" : val;
      }
    } else if (/^Standard charges:/i.test(part)) {
      // Comes from the dedicated shippingFee field in DB.
    } else if (part.includes(":")) {
      const [city, ...rest] = part.split(":");
      out.sameCityName = city.trim();
      out.sameCityDays = rest.join(":").trim();
    }
  }
}

function parseReturnsLine(line: string, out: PolicyBuilderValues) {
  const body = line.replace(/^Returns:\s*/i, "").replace(/\.$/, "");
  const parts = body.split(/\.\s+/).map((p) => p.trim()).filter(Boolean);
  for (const part of parts) {
    const retMatch = part.match(/^Returns accepted within\s+(\d+)\s+days/i);
    if (retMatch) {
      out.returnsAccepted = true;
      out.returnWindowDays = retMatch[1];
    } else if (/^No returns accepted/i.test(part)) {
      out.returnsAccepted = false;
    } else if (/^Exchanges accepted/i.test(part)) {
      out.exchangesAccepted = true;
    } else if (/^No exchanges/i.test(part)) {
      out.exchangesAccepted = false;
    } else if (/^Condition:/i.test(part)) {
      out.returnCondition = part.replace(/^Condition:\s*/i, "");
    }
  }
}

function parsePaymentLine(line: string, out: PolicyBuilderValues) {
  const body = line.replace(/^Payment:\s*/i, "").replace(/\.$/, "");
  const parts = body.split(/\.\s+/).map((p) => p.trim()).filter(Boolean);
  const found: PolicyPaymentMethod[] = [];
  for (const part of parts) {
    if (/^Advance:/i.test(part)) {
      out.advanceNote = part.replace(/^Advance:\s*/i, "");
    } else {
      for (const token of part.split(",")) {
        const id = PAYMENT_LABELS.get(token.trim().toLowerCase());
        if (id && !found.includes(id)) found.push(id);
      }
    }
  }
  out.paymentMethods = found;
}

/**
 * Parses a compiled policy back into builder fields.
 * Returns `null` for non-empty freeform text written outside the builder so we
 * never silently drop a seller's custom wording.
 */
export function parsePolicyText(text: string): PolicyBuilderValues | null {
  const trimmed = text.trim();
  if (!trimmed) return { ...DEFAULT_POLICY_BUILDER, paymentMethods: [...DEFAULT_POLICY_BUILDER.paymentMethods] };

  const lines = trimmed.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const out: PolicyBuilderValues = {
    ...DEFAULT_POLICY_BUILDER,
    sameCityName: "",
    sameCityDays: "",
    otherCitiesDays: "",
    freeDeliveryAboveRs: "",
    expressAvailable: false,
    expressNote: "",
    returnsAccepted: false,
    returnWindowDays: "7",
    exchangesAccepted: false,
    returnCondition: "",
    paymentMethods: [],
    advanceNote: "",
    discountsNote: "",
    extraNotes: "",
  };

  let matched = 0;
  for (const line of lines) {
    if (/^Delivery:/i.test(line)) {
      parseDeliveryLine(line, out);
      matched += 1;
    } else if (/^Returns:/i.test(line)) {
      parseReturnsLine(line, out);
      matched += 1;
    } else if (/^Payment:/i.test(line)) {
      parsePaymentLine(line, out);
      matched += 1;
    } else if (/^Discounts:/i.test(line)) {
      out.discountsNote = line.replace(/^Discounts:\s*/i, "");
      matched += 1;
    } else if (/^Notes:/i.test(line)) {
      out.extraNotes = line.replace(/^Notes:\s*/i, "");
      matched += 1;
    } else {
      return null;
    }
  }

  return matched > 0 ? out : null;
}
