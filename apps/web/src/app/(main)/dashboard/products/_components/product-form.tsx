"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  ImageIcon,
  Loader2,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import type {
  CreateProductInput,
  Product,
  StoreSummary,
  UpdateProductInput,
} from "@pakcommerce/shared";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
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
  fetchCurrentWorkspace,
  fetchProductById,
  updateProductApi,
  updateProductVariantApi,
} from "@/lib/api/products";
import { fetchStores, publishProductToStoreApi } from "@/lib/api/stores";
import { formatPkr, paisaToPkr, pkrToPaisa } from "@/lib/currency";
import { cn } from "@/lib/utils";
import { PROVIDER_LABELS, ProviderIcon } from "@/components/store-sync/store-provider";
import { ChannelSyncCard } from "../[id]/_components/channel-sync-card";

import { CategorySelector } from "./category-selector";
import { ImageStudio, type StudioImage } from "./image-studio";

interface VariantRow {
  id: string;
  isExisting: boolean;
  name: string;
  price: string;
  compareAtPrice: string;
  sku: string;
  quantityOnHand: string;
  reservedQuantity: number;
  trackInventory: boolean;
}

const SIZE_CHIPS = ["S", "M", "L", "XL", "Unstitched"];
const SHOE_CHIPS = ["39", "40", "41", "42", "43"];

const makeNewVariant = (name = "", price = ""): VariantRow => ({
  id: `new-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
  isExisting: false,
  name,
  price,
  compareAtPrice: "",
  sku: "",
  quantityOnHand: "0",
  reservedQuantity: 0,
  trackInventory: true,
});

interface ProductFormProps {
  mode: "create" | "edit";
  productId?: string;
}

export function ProductForm({ mode, productId }: ProductFormProps) {
  const router = useRouter();
  const isEditing = mode === "edit" && Boolean(productId);

  const [workspaceId, setWorkspaceId] = useState<string | null>(null);
  const [originalProduct, setOriginalProduct] = useState<Product | null>(null);
  const [connectedStores, setConnectedStores] = useState<StoreSummary[]>([]);
  const [selectedStoreIds, setSelectedStoreIds] = useState<string[]>([]);

  // Core fields
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [images, setImages] = useState<StudioImage[]>([]);
  const [categoryIds, setCategoryIds] = useState<string[]>([]);
  const [status, setStatus] = useState<"active" | "draft">("active");

  // Single-variant fields
  const [singleVariantId, setSingleVariantId] = useState<string | null>(null);
  const [singlePrice, setSinglePrice] = useState("");
  const [singleCompareAt, setSingleCompareAt] = useState("");
  const [singleSku, setSingleSku] = useState("");
  const [singleBarcode, setSingleBarcode] = useState("");
  const [singleStock, setSingleStock] = useState("10");
  const [singleReserved, setSingleReserved] = useState(0);
  const [singleLowStock, setSingleLowStock] = useState("5");
  const [singleTrackInventory, setSingleTrackInventory] = useState(true);

  // Multi-variant fields
  const [hasVariants, setHasVariants] = useState(false);
  const [optionName, setOptionName] = useState("Size");
  const [bulkPrice, setBulkPrice] = useState("");
  const [variants, setVariants] = useState<VariantRow[]>([makeNewVariant("M")]);

  // More details (collapsed by default)
  const [moreOpen, setMoreOpen] = useState(false);
  const [slug, setSlug] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState("");

  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
    let ignore = false;

    async function load() {
      setLoading(true);
      setError(null);
      try {
        const ws = await fetchCurrentWorkspace();
        if (ignore) return;
        setWorkspaceId(ws.id);

        const [stores, fullProduct] = await Promise.all([
          fetchStores(ws.id).catch(() => [] as StoreSummary[]),
          isEditing && productId ? fetchProductById(productId) : Promise.resolve(null),
        ]);
        if (ignore) return;
        setConnectedStores(stores.filter((s) => s.status === "connected"));

        if (fullProduct) {
          setOriginalProduct(fullProduct);
          setTitle(fullProduct.title);
          setSlug(fullProduct.slug);
          setDescription(fullProduct.description ?? "");
          setStatus(fullProduct.status === "active" ? "active" : "draft");
          setTags(fullProduct.tags ?? []);
          setCategoryIds(fullProduct.categoryIds ?? []);
          setImages(fullProduct.images ?? []);
          if (fullProduct.options.length > 0) setOptionName(fullProduct.options[0].name);

          if (fullProduct.variants.length > 1) {
            setHasVariants(true);
            setVariants(
              fullProduct.variants.map((v) => ({
                id: v.id,
                isExisting: true,
                name: v.title,
                price: String(paisaToPkr(v.price.amountMinor)),
                compareAtPrice: v.compareAtPrice
                  ? String(paisaToPkr(v.compareAtPrice.amountMinor))
                  : "",
                sku: v.sku ?? "",
                quantityOnHand: String(v.inventory.quantityOnHand ?? 0),
                reservedQuantity: v.inventory.reservedQuantity,
                trackInventory: v.inventory.trackInventory,
              })),
            );
          } else if (fullProduct.variants.length === 1) {
            const v0 = fullProduct.variants[0];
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
        }
      } catch (err) {
        if (!ignore) setError(err instanceof Error ? err.message : "Could not load form.");
      } finally {
        if (!ignore) setLoading(false);
      }
    }

    void load();
    return () => {
      ignore = true;
    };
  }, [isEditing, productId]);

  const previewImage = images.find((i) => i.isPrimary)?.url ?? images[0]?.url ?? null;
  const previewPrice = useMemo(() => {
    const num = hasVariants
      ? Number(variants.find((v) => v.price)?.price || singlePrice || 0)
      : Number(singlePrice || 0);
    return Number.isFinite(num) && num > 0 ? formatPkr(Math.round(num * 100)) : "Rs. 0";
  }, [hasVariants, variants, singlePrice]);

  const totalStock = useMemo(() => {
    if (hasVariants) {
      return variants.reduce(
        (sum, v) => sum + (v.trackInventory ? Number(v.quantityOnHand || 0) : 0),
        0,
      );
    }
    return singleTrackInventory ? Number(singleStock || 0) : null;
  }, [hasVariants, variants, singleTrackInventory, singleStock]);

  const handleQuickChip = (label: string) => {
    if (variants.some((v) => v.name.toLowerCase() === label.toLowerCase())) return;
    setVariants((prev) => {
      if (prev.length === 1 && !prev[0].name.trim()) {
        return [{ ...prev[0], name: label, price: prev[0].price || bulkPrice || singlePrice }];
      }
      return [...prev, makeNewVariant(label, bulkPrice || singlePrice)];
    });
  };

  const applyBulkPrice = () => {
    if (!bulkPrice.trim()) return;
    setVariants((prev) => prev.map((v) => ({ ...v, price: bulkPrice })));
  };

  const updateVariantField = <K extends keyof VariantRow>(
    id: string,
    field: K,
    value: VariantRow[K],
  ) => {
    setVariants((prev) => prev.map((v) => (v.id === id ? { ...v, [field]: value } : v)));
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
      throw new Error("Original price must be 0 or higher.");
    }
    return pkrToPaisa(parsed);
  };

  const parseStockCount = (raw: string, label: string, min = 0): number => {
    const parsed = Number(raw.trim() === "" ? "0" : raw);
    if (!Number.isInteger(parsed) || parsed < min) {
      throw new Error(`Quantity for ${label} must be a whole number of at least ${min}.`);
    }
    return parsed;
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!workspaceId) return;
    setError(null);

    if (!title.trim()) {
      setError("Enter a product name.");
      return;
    }

    setSubmitting(true);
    try {
      let primaryAssigned = false;
      const normalizedImages = images.map((img, idx) => {
        const wantsPrimary = img.isPrimary && !primaryAssigned;
        if (wantsPrimary) primaryAssigned = true;
        return {
          url: img.url,
          altText: img.altText ?? null,
          position: idx,
          isPrimary: wantsPrimary,
        };
      });
      if (normalizedImages.length > 0 && !primaryAssigned) {
        normalizedImages[0].isPrimary = true;
      }

      if (isEditing && productId && originalProduct) {
        const updateInput: UpdateProductInput = {
          title: title.trim(),
          slug: slug.trim() || generatedSlug || undefined,
          description: description.trim() || null,
          status,
          tags,
          categoryIds,
          images: normalizedImages,
        };
        await updateProductApi(productId, updateInput);

        if (hasVariants) {
          for (const row of variants) {
            if (!row.isExisting) continue;
            const orig = originalProduct.variants.find((v) => v.id === row.id);
            if (!orig) continue;
            const nextPrice = parsePricePaisa(row.price, row.name || "option");
            const nextCompare = parseOptionalPricePaisa(row.compareAtPrice);
            const nextSku = row.sku.trim() || null;
            const nextQty = row.trackInventory
              ? parseStockCount(row.quantityOnHand, row.name || "option", row.reservedQuantity)
              : null;

            const changed =
              row.name.trim() !== orig.title ||
              nextPrice !== orig.price.amountMinor ||
              nextCompare !== (orig.compareAtPrice?.amountMinor ?? null) ||
              nextSku !== (orig.sku ?? null) ||
              row.trackInventory !== orig.inventory.trackInventory ||
              (row.trackInventory && nextQty !== orig.inventory.quantityOnHand);
            if (!changed) continue;

            await updateProductVariantApi(productId, row.id, {
              title: row.name.trim() || orig.title,
              sku: nextSku,
              price: { amountMinor: nextPrice, currency: "PKR" },
              compareAtPrice:
                nextCompare !== null ? { amountMinor: nextCompare, currency: "PKR" } : null,
              trackInventory: row.trackInventory,
              ...(row.trackInventory && nextQty !== null ? { quantityOnHand: nextQty } : {}),
              stockNote: "Updated from product editor",
            });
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
              await updateProductVariantApi(productId, singleVariantId, {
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
            }
          }
        }

        toast.success(`Saved "${title.trim()}". Updates sync to connected stores.`);
        router.push("/dashboard/products");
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
                  state:
                    !v.trackInventory || qty === null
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
                    state:
                      !singleTrackInventory || qty === null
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
          const published: string[] = [];
          const failed: string[] = [];
          for (const storeId of selectedStoreIds) {
            const store = connectedStores.find((s) => s.id === storeId);
            const label = store?.name ?? "store";
            try {
              const res = await publishProductToStoreApi(workspaceId, created.id, storeId);
              published.push(res.storeName || label);
            } catch (publishErr) {
              failed.push(
                `${label}: ${publishErr instanceof Error ? publishErr.message : "failed"}`,
              );
            }
          }
          if (failed.length > 0) {
            toast.warning(
              `Added "${title.trim()}". ${
                published.length > 0 ? `Posted to ${published.join(", ")}. ` : ""
              }Couldn't post to ${failed.join("; ")}`,
            );
          } else {
            toast.success(`Added "${title.trim()}" and posted to ${published.join(", ")}.`);
          }
        } else {
          toast.success(`Added "${title.trim()}".`);
        }

        router.push("/dashboard/products");
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not save product.";
      setError(msg);
      toast.error(msg);
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20 text-muted-foreground text-sm">
        <Loader2 className="mr-2 size-4 animate-spin" />
        Loading…
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="mx-auto flex max-w-5xl flex-col gap-5 pb-24">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Button asChild variant="ghost" size="icon" className="size-8">
            <Link href="/dashboard/products" aria-label="Back to products">
              <ArrowLeft className="size-4" />
            </Link>
          </Button>
          <div>
            <h1 className="font-semibold text-lg tracking-tight">
              {isEditing ? originalProduct?.title ?? "Edit product" : "Add product"}
            </h1>
            <p className="text-muted-foreground text-xs">
              {isEditing
                ? "Changes sync automatically to every connected store where this product is listed."
                : "Just add the essentials below. You can post it to Shopify or WooCommerce right away or later."}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button asChild variant="outline" size="sm" disabled={submitting}>
            <Link href="/dashboard/products">Cancel</Link>
          </Button>
          <Button type="submit" size="sm" disabled={submitting}>
            {submitting ? (
              <>
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
                Saving…
              </>
            ) : isEditing ? (
              "Save changes"
            ) : (
              "Save product"
            )}
          </Button>
        </div>
      </div>

      {error ? (
        <div className="flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3.5 py-2.5 text-destructive text-sm">
          <AlertCircle className="size-4 shrink-0" />
          <span>{error}</span>
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Main Column */}
        <div className="flex flex-col gap-5 lg:col-span-8">
          <ImageStudio images={images} onChange={setImages} />

          <Card className="shadow-none">
            <CardContent className="space-y-4 pt-5">
              <div className="space-y-1.5">
                <Label htmlFor="pf-title" className="text-xs font-medium">
                  Product name
                </Label>
                <Input
                  id="pf-title"
                  placeholder="e.g. Black Cotton Kurta"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  autoFocus={!isEditing}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="pf-desc" className="text-xs font-medium">
                  Description <span className="font-normal text-muted-foreground">(optional)</span>
                </Label>
                <Textarea
                  id="pf-desc"
                  rows={3}
                  placeholder="Fabric, fit, or care notes…"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </div>

              {workspaceId ? (
                <div className="space-y-1.5">
                  <Label className="text-xs font-medium">Category / Subcategory</Label>
                  <CategorySelector
                    workspaceId={workspaceId}
                    selectedCategoryIds={categoryIds}
                    onChange={setCategoryIds}
                  />
                </div>
              ) : null}
            </CardContent>
          </Card>

          {/* Price & Stock */}
          <Card className="shadow-none">
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between gap-2">
                <CardTitle className="font-medium text-sm">Price & stock</CardTitle>
                {!isEditing ? (
                  <label className="flex items-center gap-2 text-xs text-muted-foreground">
                    Multiple sizes / colors
                    <Switch checked={hasVariants} onCheckedChange={setHasVariants} />
                  </label>
                ) : null}
              </div>
            </CardHeader>

            <CardContent className="space-y-4 pt-0">
              {!hasVariants ? (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="pf-price" className="text-xs font-medium">
                      Price (Rs.)
                    </Label>
                    <Input
                      id="pf-price"
                      type="number"
                      min="0"
                      step="1"
                      placeholder="2500"
                      value={singlePrice}
                      onChange={(e) => setSinglePrice(e.target.value)}
                      className="tabular-nums"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="pf-stock" className="text-xs font-medium">
                      Quantity available
                      {singleReserved > 0 ? (
                        <span className="ml-1.5 font-normal text-muted-foreground">
                          ({singleReserved} held)
                        </span>
                      ) : null}
                    </Label>
                    <div className="flex items-center gap-2">
                      <Input
                        id="pf-stock"
                        type="number"
                        min={singleReserved}
                        step="1"
                        disabled={!singleTrackInventory}
                        value={singleStock}
                        onChange={(e) => setSingleStock(e.target.value)}
                        className="tabular-nums disabled:opacity-50"
                      />
                    </div>
                  </div>
                  <label className="flex items-center gap-2 text-xs text-muted-foreground sm:col-span-2">
                    <Checkbox
                      checked={!singleTrackInventory}
                      onCheckedChange={(checked) => setSingleTrackInventory(!checked)}
                    />
                    Unlimited stock (don&apos;t track quantity)
                  </label>
                </div>
              ) : (
                <div className="space-y-3">
                  {!isEditing ? (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="mr-1 text-[11px] text-muted-foreground">Quick add:</span>
                      {[...SIZE_CHIPS, ...SHOE_CHIPS].map((chip) => (
                        <button
                          key={chip}
                          type="button"
                          onClick={() => handleQuickChip(chip)}
                          className="rounded-md border px-2 py-0.5 text-[11px] font-medium hover:bg-muted"
                        >
                          + {chip}
                        </button>
                      ))}
                    </div>
                  ) : null}

                  <div className="flex items-center gap-2">
                    <Input
                      type="number"
                      min="0"
                      step="1"
                      placeholder="Same price for all (Rs.)"
                      value={bulkPrice}
                      onChange={(e) => setBulkPrice(e.target.value)}
                      className="h-8 max-w-48 text-xs tabular-nums"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-8 text-xs"
                      onClick={applyBulkPrice}
                    >
                      Apply to all
                    </Button>
                  </div>

                  <div className="overflow-x-auto rounded-lg border">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b bg-muted/40 text-muted-foreground">
                        <tr>
                          <th className="px-2.5 py-2 font-medium">Size / Option</th>
                          <th className="px-2.5 py-2 font-medium">Price (Rs.)</th>
                          <th className="px-2.5 py-2 font-medium">Stock</th>
                          <th className="px-2.5 py-2 font-medium text-center">Track</th>
                          {!isEditing ? <th className="w-9 px-2 py-2" /> : null}
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {variants.map((v) => (
                          <tr key={v.id}>
                            <td className="px-2 py-1.5">
                              <Input
                                value={v.name}
                                onChange={(e) => updateVariantField(v.id, "name", e.target.value)}
                                className="h-8 min-w-24 text-xs"
                              />
                            </td>
                            <td className="px-2 py-1.5">
                              <Input
                                type="number"
                                min="0"
                                step="1"
                                value={v.price}
                                onChange={(e) => updateVariantField(v.id, "price", e.target.value)}
                                className="h-8 w-24 text-xs tabular-nums"
                              />
                            </td>
                            <td className="px-2 py-1.5">
                              <Input
                                type="number"
                                min={v.reservedQuantity}
                                step="1"
                                disabled={!v.trackInventory}
                                value={v.quantityOnHand}
                                onChange={(e) =>
                                  updateVariantField(v.id, "quantityOnHand", e.target.value)
                                }
                                className="h-8 w-20 text-xs tabular-nums disabled:opacity-50"
                              />
                            </td>
                            <td className="px-2 py-1.5 text-center">
                              <Switch
                                checked={v.trackInventory}
                                onCheckedChange={(checked) =>
                                  updateVariantField(v.id, "trackInventory", checked)
                                }
                              />
                            </td>
                            {!isEditing ? (
                              <td className="px-2 py-1.5">
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon"
                                  className="size-7 text-muted-foreground hover:text-destructive"
                                  onClick={() => {
                                    if (variants.length <= 1) return;
                                    setVariants((prev) => prev.filter((row) => row.id !== v.id));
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
                      onClick={() => setVariants((prev) => [...prev, makeNewVariant("", bulkPrice)])}
                    >
                      <Plus className="size-3.5" />
                      Add option
                    </Button>
                  ) : null}
                </div>
              )}
            </CardContent>
          </Card>

          {/* Collapsed More Details */}
          <Collapsible open={moreOpen} onOpenChange={setMoreOpen}>
            <Card className="shadow-none">
              <CollapsibleTrigger asChild>
                <button
                  type="button"
                  className="flex w-full items-center justify-between px-5 py-3.5 text-left font-medium text-sm hover:bg-muted/30"
                >
                  <span>More details</span>
                  <span className="flex items-center gap-1 text-xs font-normal text-muted-foreground">
                    Original price, SKU, barcode, tags
                    {moreOpen ? (
                      <ChevronDown className="size-4" />
                    ) : (
                      <ChevronRight className="size-4" />
                    )}
                  </span>
                </button>
              </CollapsibleTrigger>
              <CollapsibleContent>
                <CardContent className="space-y-4 border-t pt-4">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="pf-compare" className="text-xs font-medium">
                        Original price (for sale)
                      </Label>
                      <Input
                        id="pf-compare"
                        type="number"
                        min="0"
                        step="1"
                        placeholder="Optional"
                        value={singleCompareAt}
                        onChange={(e) => setSingleCompareAt(e.target.value)}
                        className="tabular-nums"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="pf-low" className="text-xs font-medium">
                        Low stock warning at
                      </Label>
                      <Input
                        id="pf-low"
                        type="number"
                        min="0"
                        step="1"
                        value={singleLowStock}
                        onChange={(e) => setSingleLowStock(e.target.value)}
                        className="tabular-nums"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="pf-sku" className="text-xs font-medium">
                        SKU
                      </Label>
                      <Input
                        id="pf-sku"
                        placeholder="Optional"
                        value={singleSku}
                        onChange={(e) => setSingleSku(e.target.value)}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="pf-barcode" className="text-xs font-medium">
                        Barcode
                      </Label>
                      <Input
                        id="pf-barcode"
                        placeholder="Optional"
                        value={singleBarcode}
                        onChange={(e) => setSingleBarcode(e.target.value)}
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="pf-slug" className="text-xs font-medium">
                      URL handle
                    </Label>
                    <Input
                      id="pf-slug"
                      placeholder={generatedSlug || "product-handle"}
                      value={slug}
                      onChange={(e) => setSlug(e.target.value)}
                      className="font-mono text-xs"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="pf-tag" className="text-xs font-medium">
                      Tags
                    </Label>
                    <div className="flex gap-2">
                      <Input
                        id="pf-tag"
                        value={tagInput}
                        onChange={(e) => setTagInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            const t = tagInput.trim().replace(/^#/, "");
                            if (t && !tags.includes(t)) {
                              setTags((prev) => [...prev, t]);
                              setTagInput("");
                            }
                          }
                        }}
                        placeholder="e.g. summer, lawn"
                        className="h-8 text-xs"
                      />
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-8 text-xs"
                        onClick={() => {
                          const t = tagInput.trim().replace(/^#/, "");
                          if (t && !tags.includes(t)) {
                            setTags((prev) => [...prev, t]);
                            setTagInput("");
                          }
                        }}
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
                              onClick={() => setTags((prev) => prev.filter((x) => x !== tag))}
                              className="text-muted-foreground hover:text-foreground"
                            >
                              <X className="size-3" />
                            </button>
                          </span>
                        ))}
                      </div>
                    ) : null}
                  </div>
                </CardContent>
              </CollapsibleContent>
            </Card>
          </Collapsible>
        </div>

        {/* Sidebar Column */}
        <div className="flex flex-col gap-5 lg:col-span-4">
          <Card className="shadow-none">
            <CardHeader className="pb-3">
              <CardTitle className="font-medium text-sm">Visibility</CardTitle>
            </CardHeader>
            <CardContent className="pt-0">
              <Select value={status} onValueChange={(v) => setStatus(v as "active" | "draft")}>
                <SelectTrigger className="h-9 text-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="active">Live (visible to buyers)</SelectItem>
                  <SelectItem value="draft">Hidden (draft)</SelectItem>
                </SelectContent>
              </Select>
            </CardContent>
          </Card>

          {/* Also post to / Publish to Shopify & WooCommerce (WORKS IN BOTH CREATE AND EDIT!) */}
          {isEditing && workspaceId && productId ? (
            <ChannelSyncCard workspaceId={workspaceId} productId={productId} />
          ) : connectedStores.length > 0 ? (
            <Card className="shadow-none">
              <CardHeader className="pb-3">
                <CardTitle className="font-medium text-sm">Also post to</CardTitle>
                <p className="text-muted-foreground text-xs">
                  Publish right away, or leave unchecked to post later from the edit screen.
                </p>
              </CardHeader>
              <CardContent className="space-y-2 pt-0">
                {connectedStores.map((store) => {
                  const checked = selectedStoreIds.includes(store.id);
                  return (
                    <label
                      key={store.id}
                      className={cn(
                        "flex cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2.5 text-xs transition-colors",
                        checked
                          ? store.provider === "shopify"
                            ? "border-emerald-600/50 bg-emerald-500/10"
                            : store.provider === "woocommerce"
                              ? "border-violet-600/50 bg-violet-500/10"
                              : "border-sky-600/50 bg-sky-500/10"
                          : "hover:bg-muted/40",
                      )}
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
                      <div className="flex size-7 shrink-0 items-center justify-center rounded-md border bg-background">
                        <ProviderIcon provider={store.provider} className="size-3.5" />
                      </div>
                      <div className="min-w-0">
                        <p className="truncate font-medium">{store.name}</p>
                        <p className="text-[11px] text-muted-foreground">
                          {PROVIDER_LABELS[store.provider]}
                        </p>
                      </div>
                    </label>
                  );
                })}
              </CardContent>
            </Card>
          ) : null}

          {/* WhatsApp Buyer Card Preview */}
          <Card className="shadow-none">
            <CardHeader className="pb-3">
              <CardTitle className="font-medium text-sm">Buyer preview</CardTitle>
            </CardHeader>
            <CardContent className="pt-0">
              <div className="overflow-hidden rounded-lg border bg-background">
                {previewImage ? (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img
                    src={previewImage}
                    alt={title || "Product preview"}
                    className="h-36 w-full object-cover"
                  />
                ) : (
                  <div className="flex h-32 w-full items-center justify-center bg-muted/40 text-muted-foreground">
                    <ImageIcon className="size-6 opacity-50" />
                  </div>
                )}
                <div className="space-y-1 p-3">
                  <p className="truncate font-medium text-sm">
                    {title.trim() || "Product name"}
                  </p>
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold tabular-nums">{previewPrice}</span>
                    <span className="text-muted-foreground">
                      {totalStock === null
                        ? "Available"
                        : totalStock > 0
                          ? `${totalStock} in stock`
                          : "Out of stock"}
                    </span>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Sticky Bottom Save Bar */}
      <div className="fixed right-0 bottom-0 left-0 z-20 border-t bg-background/95 px-6 py-3 backdrop-blur-xs lg:left-[var(--sidebar-width)]">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3">
          <span className="text-xs text-muted-foreground">
            {isEditing
              ? "Changes sync to connected stores automatically."
              : "You can edit or post to other stores anytime."}
          </span>
          <div className="flex items-center gap-2">
            <Button asChild variant="outline" size="sm" disabled={submitting}>
              <Link href="/dashboard/products">Cancel</Link>
            </Button>
            <Button type="submit" size="sm" disabled={submitting}>
              {submitting ? (
                <>
                  <Loader2 className="mr-1.5 size-3.5 animate-spin" />
                  Saving…
                </>
              ) : isEditing ? (
                "Save changes"
              ) : (
                "Save product"
              )}
            </Button>
          </div>
        </div>
      </div>
    </form>
  );
}
