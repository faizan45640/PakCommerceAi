import { describe, expect, it } from "vitest";

import {
  DEFAULT_POLICY_BUILDER,
  compilePolicyText,
  parsePolicyText,
  type PolicyBuilderValues,
} from "./policy-builder-model";

describe("policy-builder-model", () => {
  it("compiles structured fields into readable policy text", () => {
    const text = compilePolicyText(
      {
        ...DEFAULT_POLICY_BUILDER,
        freeDeliveryAboveRs: "5000",
        expressAvailable: false,
        extraNotes: "Support hours 10am-8pm.",
      },
      "200",
    );

    expect(text).toContain("Delivery: Lahore: 2-3 days. Other cities: 4-6 days. Standard charges: Rs 200.");
    expect(text).toContain("Free delivery above Rs 5000.");
    expect(text).toContain("Express / next-day delivery: Not available.");
    expect(text).toContain("Returns: Returns accepted within 7 days. Exchanges accepted within 7 days.");
    expect(text).toContain("Payment: Cash on Delivery (COD), Bank Transfer, JazzCash.");
    expect(text).toContain("Discounts: Prices are fixed; no extra discounts unless announced.");
    expect(text).toContain("Notes: Support hours 10am-8pm.");
  });

  it("round-trips compiled policy text back into builder values", () => {
    const input: PolicyBuilderValues = {
      sameCityName: "Karachi",
      sameCityDays: "1-2 days",
      otherCitiesDays: "3-5 days",
      freeDeliveryAboveRs: "4000",
      expressAvailable: true,
      expressNote: "Same day inside Karachi for Rs 400",
      returnsAccepted: true,
      returnWindowDays: "14",
      exchangesAccepted: false,
      returnCondition: "tags attached",
      paymentMethods: ["cod", "easypaisa"],
      advanceNote: "Rs 500 for orders over Rs 10000",
      discountsNote: "No discounts.",
      extraNotes: "Call before dispatch.",
    };

    const compiled = compilePolicyText(input, "250");
    expect(parsePolicyText(compiled)).toEqual(input);
  });

  it("returns defaults for empty text and null for freeform custom text", () => {
    expect(parsePolicyText("")).toEqual(DEFAULT_POLICY_BUILDER);
    expect(parsePolicyText("We deliver all over Pakistan in 3 days.")).toBeNull();
  });
});
