"use client";

import { useEffect, useMemo, useState } from "react";
import { AlertCircle, Loader2, Plus, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import type {
  CreateProductInput,
  Product,
  ProductListItem,
  StoreSummary,
  UpdateProductInput,
} from "@pakcommerce/shared";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  createProductApi,
  fetchProductById,
  updateProductApi,
  updateProductVariantApi,
} from "@/lib/api/products";
import { fetchStores, publishProductToStoreApi } from "@/lib/api/stores";
import { paisaToPkr, pkrToPaisa } from "@/lib/currency";

import { CategorySelector } from "./category-selector";
import { ImageStudio, type StudioImage } from "./image-studio";

interface VariantRow {
  id: string;
  isExisting: boolean;
  name: string;
  price: string;
  compareAtPrice: string;
  sku: string;
  barcode: string;
  quantityOnHand: string;
  reservedQuantity: number;
  lowStockThreshold: string;
  trackInventory: boolean;
}

interface ProductStudioProps {
  workspaceId: string;
  productToEdit?: ProductListItem | null;
  open?: boolean;
  isOpen?: boolean;
  onClose: () => void;
  onSuccess: () => void;
}

const DEFAULT_NEW_VARIANT = (): VariantRow => ({
  id: `new-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
  isExisting: false,
  name: "",
  price: "",
  compareAtPrice: "",
  sku: "",
  barcode: "",
  quantityOnHand: "0",
  reservedQuantity: 0,
  lowStockThreshold: "5",
  trackInventory: true,
});

export function ProductStudio({
  workspaceId,
  productToEdit,
  open,
  isOpen,
  onClose,
  onSuccess,
}: ProductStudioProps) {
  const isEditing = Boolean(productToEdit);

  const [originalProduct, setOriginalProduct] = useState<Product | null>(null);
  const [title, setTitle] = useState(() => productToEdit?.title ?? "");
  const [slug, setSlug] = useState(() => productToEdit?.slug ?? "");
  const [description, setDescription] = useState("");
  const [status, setStatus] = useState<"draft" | "active">(() =>
    productToEdit?.status === "active" ? "active" : "draft",
  );
  const [tags, setTags] = useState<string[]>(() => productToEdit?.tags ?? []);
  const [tagInput, setTagInput] = useState("");
  const [categoryIds, setCategoryIds] = useState<string[]>(
    () => productToEdit?.categoryIds ?? [],
  );
  const [images, setImages] = useState<StudioImage[]>([]);

  // Single-variant fields (used when !hasVariants)
  const [singleVariantId, setSingleVariantId] = useState<string | null>(null);
  const [singlePrice, setSinglePrice] = useState(() =>
    productToEdit ? String(paisaToPkr(productToEdit.priceRange.min.amountMinor)) : "",
  );
  const [singleCompareAt, setSingleCompareAt] = useState("");
  const [singleSku, setSingleSku] = useState("");
  const [singleBarcode, setSingleBarcode] = useState("");
  const [singleStock, setSingleStock] = useState("0");
  const [singleReserved, setSingleReserved] = useState(0);
  const [singleLowStock, setSingleLowStock] = useState("5");
  const [singleTrackInventory, setSingleTrackInventory] = useState(true);

  // Multi-variant fields
  const [hasVariants, setHasVariants] = useState(false);
  const [optionName, setOptionName] = useState("Size");
  const [variants, setVariants] = useState<VariantRow[]>([DEFAULT_NEW_VARIANT()]);

  const [isLoadingDetails, setIsLoadingDetails] = useState(() => Boolean(productToEdit));
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Connected stores to publish to immediately on create
  const [connectedStores, setConnectedStores] = useState<StoreSummary[]>([]);
  const [selectedStoreIds, setSelectedStoreIds] = useState<string[]>([]);

  useEffect(() => {
    if (isEditing) return;
    let ignore = false;
    fetchStores(workspaceId)
      .then((stores) => {
        if (!ignore) {
          setConnectedStores(stores.filter((s) => s.status === "connected"));
        }
      })
      .catch(() => {
        if (!ignore) setConnectedStores([]);
      });
    return () => {
      ignore = true;
    };
  }, [isEditing, workspaceId]);

  const generatedSlug = useMemo(
    () =>
      title
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, ""),
    [title],
  );

  useEffect(() => {
    if (!productToEdit) return;

    let ignore = false;
    setIsLoadingDetails(true);
    setErrorMessage(null);

    fetchProductById(productToEdit.id)
      .then((full) => {
        if (ignore) return;
        setOriginalProduct(full);
        setTitle(full.title);
        setSlug(full.slug);
        setDescription(full.description ?? "");
        setStatus(full.status === "active" ? "active" : "draft");
        setTags(full.tags ?? []);
        setCategoryIds(full.categoryIds ?? []);
        setImages(full.images ?? []);

        if (full.options.length > 0) {
          setOptionName(full.options[0].name);
        }

        if (full.variants.length > 1) {
          setHasVariants(true);
          setVariants(
            full.variants.map((v) => ({
              id: v.id,
              isExisting: true,
              name: v.title,
              price: String(paisaToPkr(v.price.amountMinor)),
              compareAtPrice: v.compareAtPrice
                ? String(paisaToPkr(v.compareAtPrice.amountMinor))
                : "",
              sku: v.sku ?? "",
              barcode: v.barcode ?? "",
              quantityOnHand: String(v.inventory.quantityOnHand ?? 0),
              reservedQuantity: v.inventory.reservedQuantity,
              lowStockThreshold: String(v.inventory.lowStockThreshold ?? 5),
              trackInventory: v.inventory.trackInventory,
            })),
          );
        } else if (full.variants.length === 1) {
          const v0 = full.variants[0];
          setHasVariants(false);
          setSingleVariantId(v0.id);
          setSinglePrice(String(paisaToPkr(v0.price.amountMinor)));
          setSingleCompareAt(
            v0.compareAtPrice ? String(paisaToPkr(v0.compareAtPrice.amountMinor)) : "",
          );
          setSingleSku(v0.sku ?? "");
          setSingleBarcode(v0.barcode ?? "");
          setSingleStock(String(v0.inventory.quantityOnHand ?? 0));
          setSingleReserved(v0.inventory.reservedQuantity);
          setSingleLowStock(String(v0.inventory.lowStockThreshold ?? 5));
          setSingleTrackInventory(v0.inventory.trackInventory);
        }
      })
      .catch((err) => {
        if (!ignore) {
          setErrorMessage(
            err instanceof Error ? err.message : "Could not load product details.",
          );
        }
      })
      .finally(() => {
        if (!ignore) setIsLoadingDetails(false);
      });

    return () => {
      ignore = true;
    };
  }, [productToEdit]);

  const handleAddTag = () => {
    const cleaned = tagInput.trim().replace(/^#/, "");
    if (!cleaned || tags.includes(cleaned)) return;
    setTags((prev) => [...prev, cleaned]);
    setTagInput("");
  };

  const handleRemoveTag = (target: string) => {
    setTags((prev) => prev.filter((t) => t !== target));
  };

  const updateVariantField = <K extends keyof VariantRow>(
    id: string,
    field: K,
    value: VariantRow[K],
  ) => {
    setVariants((prev) =>
      prev.map((row) => (row.id === id ? { ...row, [field]: value } : row)),
    );
  };

  const parsePricePaisa = (raw: string, label: string): number => {
    const parsed = Number(raw);
    if (raw.trim() === "" || !Number.isFinite(parsed) || parsed < 0) {
      throw new Error(`Enter a valid price for ${label}.`);
    }
    return pkrToPaisa(parsed);
  };

  const parseOptionalPricePaisa = (raw: string): number | null => {
    if (raw.trim() === "") return null;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || parsed < 0) {
      throw new Error("Compare-at price must be 0 or greater.");
    }
    return pkrToPaisa(parsed);
  };

  const parseStockCount = (raw: string, label: string, min = 0): number => {
    const parsed = Number(raw.trim() === "" ? "0" : raw);
    if (!Number.isInteger(parsed) || parsed < min) {
      throw new Error(`Stock for ${label} must be a whole number of at least ${min}.`);
    }
    return parsed;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    if (!title.trim()) {
      setErrorMessage("Product title is required.");
      return;
    }

    setIsSubmitting(true);
    try {
      const imagesPayload = images.map((img, idx) => ({
        url: img.url,
        altText: img.altText ?? null,
        position: idx,
        isPrimary: idx === 0 ? true : img.isPrimary && idx === images.findIndex((i) => i.isPrimary),
      }));
      // Ensure at most one primary image.
      let primaryAssigned = false;
      const normalizedImages = imagesPayload.map((img) => {
        if (img.isPrimary && !primaryAssigned) {
          primaryAssigned = true;
          return img;
        }
        return { ...img, isPrimary: false };
      });
      if (normalizedImages.length > 0 && !primaryAssigned) {
        normalizedImages[0].isPrimary = true;
      }

      if (isEditing && productToEdit && originalProduct) {
        const updateInput: UpdateProductInput = {
          title: title.trim(),
          slug: slug.trim() || generatedSlug || undefined,
          description: description.trim() || null,
          status,
          tags,
          categoryIds,
          images: normalizedImages,
        };

        await updateProductApi(productToEdit.id, updateInput);

        // Save any variant price, SKU, barcode, tracking, or stock changes.
        let updatedVariantsCount = 0;
        if (hasVariants) {
          for (const row of variants) {
            if (!row.isExisting) continue;
            const orig = originalProduct.variants.find((v) => v.id === row.id);
            if (!orig) continue;

            const nextPrice = parsePricePaisa(row.price, row.name || "variant");
            const nextCompare = parseOptionalPricePaisa(row.compareAtPrice);
            const nextSku = row.sku.trim() || null;
            const nextQty = row.trackInventory
              ? parseStockCount(row.quantityOnHand, row.name || "variant", row.reservedQuantity)
              : null;

            const changed =
              row.name.trim() !== orig.title ||
              nextPrice !== orig.price.amountMinor ||
              nextCompare !== (orig.compareAtPrice?.amountMinor ?? null) ||
              nextSku !== (orig.sku ?? null) ||
              row.trackInventory !== orig.inventory.trackInventory ||
              (row.trackInventory && nextQty !== orig.inventory.quantityOnHand);

            if (!changed) continue;

            await updateProductVariantApi(productToEdit.id, row.id, {
              title: row.name.trim() || orig.title,
              sku: nextSku,
              price: { amountMinor: nextPrice, currency: "PKR" },
              compareAtPrice:
                nextCompare !== null ? { amountMinor: nextCompare, currency: "PKR" } : null,
              trackInventory: row.trackInventory,
              ...(row.trackInventory && nextQty !== null ? { quantityOnHand: nextQty } : {}),
              stockNote: "Updated from product editor",
            });
            updatedVariantsCount += 1;
          }
        } else if (singleVariantId) {
          const orig = originalProduct.variants.find((v) => v.id === singleVariantId);
          if (orig) {
            const nextPrice = parsePricePaisa(singlePrice, "this product");
            const nextCompare = parseOptionalPricePaisa(singleCompareAt);
            const nextSku = singleSku.trim() || null;
            const nextBarcode = singleBarcode.trim() || null;
            const nextThreshold = Math.max(0, parseInt(singleLowStock, 10) || 0);
            const nextQty = singleTrackInventory
              ? parseStockCount(singleStock, "this product", singleReserved)
              : null;

            const changed =
              nextPrice !== orig.price.amountMinor ||
              nextCompare !== (orig.compareAtPrice?.amountMinor ?? null) ||
              nextSku !== (orig.sku ?? null) ||
              nextBarcode !== (orig.barcode ?? null) ||
              nextThreshold !== (orig.inventory.lowStockThreshold ?? 0) ||
              singleTrackInventory !== orig.inventory.trackInventory ||
              (singleTrackInventory && nextQty !== orig.inventory.quantityOnHand);

            if (changed) {
              await updateProductVariantApi(productToEdit.id, singleVariantId, {
                sku: nextSku,
                barcode: nextBarcode,
                price: { amountMinor: nextPrice, currency: "PKR" },
                compareAtPrice:
                  nextCompare !== null ? { amountMinor: nextCompare, currency: "PKR" } : null,
                lowStockThreshold: nextThreshold,
                trackInventory: singleTrackInventory,
                ...(singleTrackInventory && nextQty !== null ? { quantityOnHand: nextQty } : {}),
                stockNote: "Updated from product editor",
              });
              updatedVariantsCount += 1;
            }
          }
        }

        toast.success(
          updatedVariantsCount > 0
            ? `Saved "${title.trim()}" and synced changes to connected stores.`
            : `Saved "${title.trim()}". Updates will sync to connected stores.`,
        );
      } else {
        const variantsPayload = hasVariants
          ? variants.map((v, index) => {
              const label = v.name.trim() || `Option ${index + 1}`;
              const priceMinor = parsePricePaisa(v.price, label);
              const compareMinor = parseOptionalPricePaisa(v.compareAtPrice);
              const qty = v.trackInventory ? parseStockCount(v.quantityOnHand, label) : null;
              return {
                title: label,
                sku: v.sku.trim() || null,
                barcode: null,
                status: "active" as const,
                price: { amountMinor: priceMinor, currency: "PKR" as const },
                compareAtPrice:
                  compareMinor !== null
                    ? { amountMinor: compareMinor, currency: "PKR" as const }
                    : null,
                optionValues: [{ optionName: optionName.trim() || "Option", value: label }],
                inventory: {
                  trackInventory: v.trackInventory,
                  quantityOnHand: qty,
                  lowStockThreshold: 5,
                  state: !v.trackInventory || qty === null
                    ? ("untracked" as const)
                    : qty <= 0
                      ? ("out_of_stock" as const)
                      : qty <= 5
                        ? ("low_stock" as const)
                        : ("in_stock" as const),
                },
                position: index,
              };
            })
          : [
              (() => {
                const priceMinor = parsePricePaisa(singlePrice, "this product");
                const compareMinor = parseOptionalPricePaisa(singleCompareAt);
                const threshold = Math.max(0, parseInt(singleLowStock, 10) || 0);
                const qty = singleTrackInventory
                  ? parseStockCount(singleStock, "this product")
                  : null;
                return {
                  title: "Default",
                  sku: singleSku.trim() || null,
                  barcode: singleBarcode.trim() || null,
                  status: "active" as const,
                  price: { amountMinor: priceMinor, currency: "PKR" as const },
                  compareAtPrice:
                    compareMinor !== null
                      ? { amountMinor: compareMinor, currency: "PKR" as const }
                      : null,
                  optionValues: [],
                  inventory: {
                    trackInventory: singleTrackInventory,
                    quantityOnHand: qty,
                    lowStockThreshold: threshold,
                    state: !singleTrackInventory || qty === null
                      ? ("untracked" as const)
                      : qty <= 0
                        ? ("out_of_stock" as const)
                        : qty <= threshold
                          ? ("low_stock" as const)
                          : ("in_stock" as const),
                  },
                  position: 0,
                };
              })(),
            ];

        const createInput: CreateProductInput = {
          workspaceId,
          title: title.trim(),
          slug: slug.trim() || generatedSlug || undefined,
          description: description.trim() || null,
          status,
          tags,
          categoryIds,
          options: hasVariants
            ? [
                {
                  name: optionName.trim() || "Option",
                  values: variants.map((v, i) => v.name.trim() || `Option ${i + 1}`),
                  position: 0,
                },
              ]
            : [],
          variants: variantsPayload,
          images: normalizedImages,
        };

        const created = await createProductApi(createInput);

        if (selectedStoreIds.length > 0) {
          const publishedNames: string[] = [];
          const failedMessages: string[] = [];

          for (const storeId of selectedStoreIds) {
            const store = connectedStores.find((s) => s.id === storeId);
            const storeLabel = store?.name ?? "store";
            try {
              const res = await publishProductToStoreApi(workspaceId, created.id, storeId);
              publishedNames.push(res.storeName || storeLabel);
            } catch (publishErr) {
              const reason =
                publishErr instanceof Error ? publishErr.message : "publish failed";
              failedMessages.push(`${storeLabel}: ${reason}`);
            }
          }

          if (failedMessages.length > 0) {
            toast.warning(
              `Added "${title.trim()}". ${
                publishedNames.length > 0 ? `Published to ${publishedNames.join(", ")}. ` : ""
              }Couldn't publish to ${failedMessages.join("; ")}`,
            );
          } else {
            toast.success(
              `Added "${title.trim()}" and published to ${publishedNames.join(", ")}.`,
            );
          }
        } else {
          toast.success(`Added "${title.trim()}".`);
        }
      }

      onSuccess();
      onClose();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not save product.";
      setErrorMessage(msg);
      toast.error(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  const isStudioOpen = open ?? isOpen ?? true;
  if (!isStudioOpen) return null;

  return (
    <div className="mb-6 rounded-xl border bg-card">
      <div className="flex flex-col gap-3 border-b px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h2 className="truncate font-semibold text-base tracking-tight">
            {isEditing ? `Edit ${title || productToEdit?.title}` : "Add product"}
          </h2>
          <p className="text-muted-foreground text-xs">
            {isEditing
              ? "Title, description, status, tags, price, SKU, and stock changes sync to connected stores automatically."
              : "Create a product in your main catalog. You can list it on connected stores once saved."}
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <Button type="button" variant="outline" size="sm" onClick={onClose} disabled={isSubmitting}>
            Cancel
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={(e) => void handleSubmit(e)}
            disabled={isSubmitting || isLoadingDetails}
          >
            {isSubmitting ? (
              <>
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
                Saving…
              </>
            ) : isEditing ? (
              "Save changes"
            ) : (
              "Create product"
            )}
          </Button>
        </div>
      </div>

      {isLoadingDetails ? (
        <div className="flex items-center justify-center py-14 text-muted-foreground text-sm">
          <Loader2 className="mr-2 size-4 animate-spin" />
          Loading product…
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="p-5">
          {errorMessage ? (
            <div className="mb-5 flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3.5 py-2.5 text-destructive text-sm">
              <AlertCircle className="size-4 shrink-0" />
              <span>{errorMessage}</span>
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            {/* Main column */}
            <div className="flex flex-col gap-5 lg:col-span-8">
              <Card className="shadow-none">
                <CardContent className="space-y-4 pt-5">
                  <div className="space-y-1.5">
                    <Label htmlFor="product-title" className="text-xs font-medium">
                      Title
                    </Label>
                    <Input
                      id="product-title"
                      placeholder="Short sleeve cotton shirt"
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      autoFocus={!isEditing}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="product-description" className="text-xs font-medium">
                      Description
                    </Label>
                    <Textarea
                      id="product-description"
                      placeholder="Material, sizing, care instructions…"
                      rows={4}
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      className="resize-y text-sm"
                    />
                  </div>
                </CardContent>
              </Card>

              <ImageStudio images={images} onChange={setImages} />

              {/* Pricing & Inventory (Single Variant) */}
              {!hasVariants ? (
                <Card className="shadow-none">
                  <CardHeader className="pb-3">
                    <CardTitle className="font-medium text-sm">Pricing & inventory</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <Label htmlFor="price-pkr" className="text-xs font-medium">
                          Price (PKR)
                        </Label>
                        <Input
                          id="price-pkr"
                          type="number"
                          min="0"
                          step="1"
                          placeholder="0"
                          value={singlePrice}
                          onChange={(e) => setSinglePrice(e.target.value)}
                          className="tabular-nums"
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="compare-price-pkr" className="text-xs font-medium">
                          Compare-at price
                        </Label>
                        <Input
                          id="compare-price-pkr"
                          type="number"
                          min="0"
                          step="1"
                          placeholder="Optional"
                          value={singleCompareAt}
                          onChange={(e) => setSingleCompareAt(e.target.value)}
                          className="tabular-nums"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <Label htmlFor="single-sku" className="text-xs font-medium">
                          SKU
                        </Label>
                        <Input
                          id="single-sku"
                          placeholder="Optional"
                          value={singleSku}
                          onChange={(e) => setSingleSku(e.target.value)}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="single-barcode" className="text-xs font-medium">
                          Barcode
                        </Label>
                        <Input
                          id="single-barcode"
                          placeholder="Optional"
                          value={singleBarcode}
                          onChange={(e) => setSingleBarcode(e.target.value)}
                        />
                      </div>
                    </div>

                    <div className="flex items-center justify-between rounded-lg border px-3 py-2.5">
                      <div>
                        <p className="font-medium text-xs">Track quantity</p>
                        <p className="text-muted-foreground text-[11px]">
                          Required for automatic stock sync with Shopify and WooCommerce.
                        </p>
                      </div>
                      <Switch
                        checked={singleTrackInventory}
                        onCheckedChange={setSingleTrackInventory}
                      />
                    </div>

                    {singleTrackInventory ? (
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div className="space-y-1.5">
                          <Label htmlFor="product-stock" className="text-xs font-medium">
                            Available quantity
                            {singleReserved > 0 ? (
                              <span className="ml-1.5 font-normal text-muted-foreground">
                                ({singleReserved} reserved)
                              </span>
                            ) : null}
                          </Label>
                          <Input
                            id="product-stock"
                            type="number"
                            min={singleReserved}
                            step={1}
                            value={singleStock}
                            onChange={(e) => setSingleStock(e.target.value)}
                            className="tabular-nums"
                          />
                        </div>
                        <div className="space-y-1.5">
                          <Label htmlFor="low-stock-threshold" className="text-xs font-medium">
                            Low stock alert at
                          </Label>
                          <Input
                            id="low-stock-threshold"
                            type="number"
                            min={0}
                            step={1}
                            value={singleLowStock}
                            onChange={(e) => setSingleLowStock(e.target.value)}
                            className="tabular-nums"
                          />
                        </div>
                      </div>
                    ) : null}
                  </CardContent>
                </Card>
              ) : null}

              {/* Variants Section */}
              <Card className="shadow-none">
                <CardHeader className="pb-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <CardTitle className="font-medium text-sm">Variants</CardTitle>
                      <p className="text-muted-foreground text-xs">
                        {isEditing
                          ? "Edit price, SKU, tracking, and on-hand stock per variant."
                          : "Add options like sizes or colors."}
                      </p>
                    </div>
                    {!isEditing ? (
                      <Switch
                        checked={hasVariants}
                        onCheckedChange={(checked) => {
                          setHasVariants(checked);
                          if (checked && variants.length === 0) {
                            setVariants([DEFAULT_NEW_VARIANT()]);
                          }
                        }}
                      />
                    ) : null}
                  </div>
                </CardHeader>

                {hasVariants ? (
                  <CardContent className="space-y-3 pt-0">
                    {!isEditing ? (
                      <div className="flex items-center gap-2">
                        <Label htmlFor="option-name" className="shrink-0 text-xs">
                          Option name
                        </Label>
                        <Input
                          id="option-name"
                          value={optionName}
                          onChange={(e) => setOptionName(e.target.value)}
                          placeholder="Size"
                          className="h-8 max-w-44 text-xs"
                        />
                      </div>
                    ) : null}

                    <div className="overflow-x-auto rounded-lg border">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b bg-muted/40 text-muted-foreground">
                          <tr>
                            <th className="px-3 py-2 font-medium">Variant</th>
                            <th className="px-3 py-2 font-medium">Price (PKR)</th>
                            <th className="px-3 py-2 font-medium">SKU</th>
                            <th className="px-3 py-2 font-medium text-center">Track</th>
                            <th className="px-3 py-2 font-medium">Stock</th>
                            {!isEditing ? <th className="w-9 px-2 py-2" /> : null}
                          </tr>
                        </thead>
                        <tbody className="divide-y">
                          {variants.map((variant) => (
                            <tr key={variant.id}>
                              <td className="px-2 py-2">
                                <Input
                                  value={variant.name}
                                  onChange={(e) =>
                                    updateVariantField(variant.id, "name", e.target.value)
                                  }
                                  placeholder="Medium"
                                  className="h-8 min-w-28 text-xs"
                                />
                              </td>
                              <td className="px-2 py-2">
                                <Input
                                  type="number"
                                  min="0"
                                  step="1"
                                  value={variant.price}
                                  onChange={(e) =>
                                    updateVariantField(variant.id, "price", e.target.value)
                                  }
                                  placeholder="0"
                                  className="h-8 w-24 tabular-nums text-xs"
                                />
                              </td>
                              <td className="px-2 py-2">
                                <Input
                                  value={variant.sku}
                                  onChange={(e) =>
                                    updateVariantField(variant.id, "sku", e.target.value)
                                  }
                                  placeholder="SKU"
                                  className="h-8 w-28 text-xs"
                                />
                              </td>
                              <td className="px-2 py-2 text-center">
                                <Switch
                                  checked={variant.trackInventory}
                                  onCheckedChange={(checked) =>
                                    updateVariantField(variant.id, "trackInventory", checked)
                                  }
                                  aria-label={`Track stock for ${variant.name || "variant"}`}
                                />
                              </td>
                              <td className="px-2 py-2">
                                <Input
                                  type="number"
                                  min={variant.reservedQuantity}
                                  step="1"
                                  disabled={!variant.trackInventory}
                                  value={variant.quantityOnHand}
                                  onChange={(e) =>
                                    updateVariantField(
                                      variant.id,
                                      "quantityOnHand",
                                      e.target.value,
                                    )
                                  }
                                  className="h-8 w-20 tabular-nums text-xs disabled:opacity-50"
                                />
                              </td>
                              {!isEditing ? (
                                <td className="px-2 py-2">
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon"
                                    className="size-7 text-muted-foreground hover:text-destructive"
                                    onClick={() => {
                                      if (variants.length <= 1) return;
                                      setVariants((prev) =>
                                        prev.filter((row) => row.id !== variant.id),
                                      );
                                    }}
                                  >
                                    <Trash2 className="size-3.5" />
                                  </Button>
                                </td>
                              ) : null}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    {!isEditing ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-8 gap-1 text-xs"
                        onClick={() =>
                          setVariants((prev) => [
                            ...prev,
                            {
                              ...DEFAULT_NEW_VARIANT(),
                              price: singlePrice || "",
                            },
                          ])
                        }
                      >
                        <Plus className="size-3.5" />
                        Add variant
                      </Button>
                    ) : null}
                  </CardContent>
                ) : null}
              </Card>
            </div>

            {/* Sidebar column */}
            <div className="flex flex-col gap-5 lg:col-span-4">
              <Card className="shadow-none">
                <CardHeader className="pb-3">
                  <CardTitle className="font-medium text-sm">Status</CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  <Select
                    value={status}
                    onValueChange={(value) => setStatus(value as "draft" | "active")}
                  >
                    <SelectTrigger className="h-9 text-sm">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="active">Active</SelectItem>
                      <SelectItem value="draft">Draft</SelectItem>
                    </SelectContent>
                  </Select>
                  <div className="space-y-1.5">
                    <Label htmlFor="product-slug" className="text-xs font-medium">
                      URL handle
                    </Label>
                    <Input
                      id="product-slug"
                      value={slug}
                      placeholder={generatedSlug || "product-handle"}
                      onChange={(e) => setSlug(e.target.value)}
                      className="h-9 font-mono text-xs"
                    />
                  </div>
                </CardContent>
              </Card>

              {!isEditing && connectedStores.length > 0 ? (
                <Card className="shadow-none">
                  <CardHeader className="pb-3">
                    <CardTitle className="font-medium text-sm">Sales channels</CardTitle>
                    <p className="text-muted-foreground text-xs">
                      Also publish this new product to connected stores now.
                    </p>
                  </CardHeader>
                  <CardContent className="space-y-2.5 pt-0">
                    {connectedStores.map((store) => {
                      const checked = selectedStoreIds.includes(store.id);
                      return (
                        <label
                          key={store.id}
                          className="flex cursor-pointer items-center gap-2.5 rounded-md border px-3 py-2 text-xs hover:bg-muted/40"
                        >
                          <Checkbox
                            checked={checked}
                            onCheckedChange={(next) => {
                              setSelectedStoreIds((prev) =>
                                next
                                  ? [...new Set([...prev, store.id])]
                                  : prev.filter((id) => id !== store.id),
                              );
                            }}
                          />
                          <div className="min-w-0">
                            <p className="truncate font-medium">{store.name}</p>
                            <p className="text-[11px] text-muted-foreground capitalize">
                              {store.provider}
                            </p>
                          </div>
                        </label>
                      );
                    })}
                  </CardContent>
                </Card>
              ) : null}

              <Card className="shadow-none">
                <CardHeader className="pb-3">
                  <CardTitle className="font-medium text-sm">Organization</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="space-y-1.5">
                    <Label className="text-xs font-medium">Categories</Label>
                    <CategorySelector
                      workspaceId={workspaceId}
                      selectedCategoryIds={categoryIds}
                      onChange={setCategoryIds}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="product-tag-input" className="text-xs font-medium">
                      Tags
                    </Label>
                    <div className="flex gap-2">
                      <Input
                        id="product-tag-input"
                        value={tagInput}
                        onChange={(e) => setTagInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            handleAddTag();
                          }
                        }}
                        placeholder="Add tag"
                        className="h-8 text-xs"
                      />
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-8 text-xs"
                        onClick={handleAddTag}
                      >
                        Add
                      </Button>
                    </div>
                    {tags.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {tags.map((tag) => (
                          <span
                            key={tag}
                            className="inline-flex items-center gap-1 rounded-md border bg-muted/50 px-2 py-0.5 text-xs"
                          >
                            {tag}
                            <button
                              type="button"
                              onClick={() => handleRemoveTag(tag)}
                              className="text-muted-foreground hover:text-foreground"
                              aria-label={`Remove ${tag}`}
                            >
                              <X className="size-3" />
                            </button>
                          </span>
                        ))}
                      </div>
                    ) : null}
                  </div>
                </CardContent>
              </Card>
            </div>
          </div>
        </form>
      )}
    </div>
  );
}
