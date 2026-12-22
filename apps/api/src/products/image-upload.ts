import { createHash } from "node:crypto";
import type { NextFunction, Request, Response } from "express";

import {
  imageExtensionForMime,
  PRODUCT_IMAGES_BUCKET,
  uploadPublicAsset,
} from "../lib/storage.js";
import { getCurrentWorkspace } from "../workspaces/workspace-service.js";
import { sellerContext } from "./seller-context.js";

const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB
const ALLOWED_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/avif",
]);

/**
 * Raw binary product-image upload into Supabase Storage's public `product-images`
 * bucket so Shopify, WooCommerce, and the dashboard share a permanent HTTPS URL.
 */
export async function productImageUploadHandler(
  request: Request,
  response: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const auth = sellerContext(request);
    const rawHeader = String(request.headers["content-type"] ?? "");
    const contentType = rawHeader.split(";")[0]!.trim().toLowerCase();

    if (!ALLOWED_TYPES.has(contentType)) {
      response.status(400).json({
        error: {
          code: "invalid_image_type",
          message: "Please upload a JPEG, PNG, WebP, GIF, or AVIF image.",
        },
      });
      return;
    }

    const body = request.body;
    if (!Buffer.isBuffer(body) || body.byteLength === 0) {
      response.status(400).json({
        error: { code: "empty_image", message: "No image file was received." },
      });
      return;
    }
    if (body.byteLength > MAX_IMAGE_BYTES) {
      response.status(413).json({
        error: { code: "image_too_large", message: "Image must be 10 MB or smaller." },
      });
      return;
    }

    const workspace = await getCurrentWorkspace(auth);
    const hash = createHash("sha256").update(body).digest("hex").slice(0, 16);
    const ext = imageExtensionForMime(contentType);
    const objectPath = `${workspace.id}/uploads/${hash}.${ext}`;

    const url = await uploadPublicAsset(PRODUCT_IMAGES_BUCKET, objectPath, body, contentType);
    if (!url) {
      response.status(502).json({
        error: { code: "upload_failed", message: "Could not save image to storage. Please try again." },
      });
      return;
    }

    response.status(201).json({ data: { url } });
  } catch (error) {
    next(error);
  }
}
