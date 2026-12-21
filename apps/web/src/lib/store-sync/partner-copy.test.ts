import { describe, expect, it } from "vitest";

import {
  PARTNER_PERMISSION_COPY,
  catalogImportMessage,
  describePartnerAccess,
  shareScopeLabel,
  storeListingMessage,
} from "./partner-copy";

describe("partner copy", () => {
  it("names permissions by what the partner may do", () => {
    expect(PARTNER_PERMISSION_COPY.view_only.label).toBe("Can view");
    expect(PARTNER_PERMISSION_COPY.auto_sync.label).toBe("Can view and resell");
    expect(PARTNER_PERMISSION_COPY.view_only.description).toContain("can't copy");
  });

  it("turns access log actions into sentences", () => {
    expect(describePartnerAccess({ partner_email: "ali@boutique.pk", action: "import_product" })).toBe(
      "ali@boutique.pk copied a product into their catalog",
    );
    expect(describePartnerAccess({ partner_email: "ali@boutique.pk", action: "publish_product" })).toBe(
      "ali@boutique.pk listed one of your products on their store",
    );
  });

  it("labels what a share covers", () => {
    expect(shareScopeLabel({ category_id: null, product_id: null })).toBe("Whole catalog");
    expect(shareScopeLabel({ category_id: "c1", product_id: null }, () => "Lawn")).toBe("Category: Lawn");
    expect(shareScopeLabel({ category_id: "c1", product_id: null }, () => undefined)).toBe("One category");
    expect(shareScopeLabel({ category_id: null, product_id: "p1" })).toBe("One product");
  });

  it("says a catalog import is not listed anywhere yet", () => {
    expect(catalogImportMessage({ created: true, publishedStoreId: null })).toBe(
      "Added to your catalog. It isn't listed on any of your stores yet.",
    );
    expect(catalogImportMessage({ created: false, publishedStoreId: null })).toBe(
      "This product is already in your catalog.",
    );
  });

  it("tells an already-listed product apart from a new listing", () => {
    expect(storeListingMessage({ created: false, publishedStoreId: "s1" }, "My Shopify")).toBe(
      "Listed on My Shopify. Its stock will follow your partner's automatically.",
    );
    expect(storeListingMessage({ created: false, publishedStoreId: null }, "My Shopify")).toBe(
      "It's already listed on My Shopify. Nothing changed.",
    );
  });
});
