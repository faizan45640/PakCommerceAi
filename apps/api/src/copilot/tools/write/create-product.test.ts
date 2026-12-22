import { describe, expect, it, vi } from "vitest";

vi.mock("../../../workspaces/workspace-service.js", () => ({
  getCurrentWorkspace: vi.fn().mockResolvedValue({ id: "00000000-0000-4000-8000-000000000001" }),
}));

const createProductMock = vi.fn().mockResolvedValue({
  id: "00000000-0000-4000-8000-000000000099",
  title: "White Shirt",
  status: "active",
  variants: [
    { id: "v1", title: "S", sku: "WS-S", price: { amountMinor: 400000 }, inventory: { quantityOnHand: 0 }, status: "active" },
    { id: "v2", title: "M", sku: "WS-M", price: { amountMinor: 400000 }, inventory: { quantityOnHand: 2 }, status: "active" },
    { id: "v3", title: "XL", sku: "WS-XL", price: { amountMinor: 400000 }, inventory: { quantityOnHand: 0 }, status: "active" },
  ],
});

vi.mock("../../../products/product-service.js", () => ({
  createProduct: (...args: unknown[]) => createProductMock(...args),
}));

import { createProductTool } from "./create-product.js";

describe("createProductTool", () => {
  it("accepts optionName with multiple variants and sets options[0].position = 0", async () => {
    const tool = createProductTool({ sellerId: "s1", db: {} as never });
    const result = await tool.execute({
      title: "White Shirt",
      description: "Soft white cotton shirt.",
      status: "active",
      tags: ["white", "shirt", "cotton"],
      categoryIds: ["23d6ec90-20cd-4aad-a7e3-55f8943f2916"],
      optionName: "Size",
      variants: [
        { sku: "WS-S", title: "S", pricePkr: 4000, quantity: 0, trackInventory: true },
        { sku: "WS-M", title: "M", pricePkr: 4000, quantity: 2, trackInventory: true },
        { sku: "WS-XL", title: "XL", pricePkr: 4000, quantity: 0, trackInventory: true },
      ],
    });

    expect(result.status).toBe("created");
    expect(result.variantCount).toBe(3);
    expect(result.totalStock).toBe(2);
    const parsedInput = createProductMock.mock.calls[0]![1];
    expect(parsedInput.options).toEqual([{ name: "Size", values: ["S", "M", "XL"], position: 0 }]);
    expect(parsedInput.variants[1].optionValues).toEqual([{ optionName: "Size", value: "M" }]);
  });
});
