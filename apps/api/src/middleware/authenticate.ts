import type { AppSupabaseClient } from "@pakcommerce/integrations/supabase";
import {
  assertSupabaseConfig,
  createSupabaseUserClient,
  getSupabaseConfigFromEnv,
} from "@pakcommerce/integrations/supabase";
import type { NextFunction, Request, Response } from "express";

import { UnauthorizedError } from "../lib/http-errors.js";

/**
 * What a handler may rely on once `authenticate` has run.
 *
 * `db` is scoped to this one request and carries the caller's token, so every
 * query it makes is already filtered by the RLS policies. `sellerId` comes from
 * the verified token, never from the request body - the product contract is
 * explicit that a client may send `workspaceId` but never its own `sellerId`.
 */
export interface AuthenticatedContext {
  sellerId: string;
  accessToken: string;
  db: AppSupabaseClient;
}

declare module "express-serve-static-core" {
  interface Request {
    auth?: AuthenticatedContext;
  }
}

function readBearerToken(header: string | undefined): string | null {
  if (!header) return null;

  const [scheme, token] = header.split(" ");
  if (!scheme || scheme.toLowerCase() !== "bearer") return null;

  return token?.trim() || null;
}

/**
 * Turns a bearer token into a request-scoped, seller-scoped database client.
 *
 * The token is verified by Supabase (`getUser` checks the signature against the
 * project's secret), not decoded and trusted locally - a JWT is only meaningful
 * once someone has checked who signed it.
 */
export async function authenticate(
  request: Request,
  _response: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const accessToken = readBearerToken(request.header("authorization"));

    if (!accessToken) {
      throw new UnauthorizedError("Missing bearer token.");
    }

    const config = getSupabaseConfigFromEnv();
    assertSupabaseConfig(config);

    const db = createSupabaseUserClient(config, accessToken);
    const { data, error } = await db.auth.getUser();

    if (error || !data.user) {
      throw new UnauthorizedError("Invalid or expired token.");
    }

    // seller_profiles.id IS profiles.id IS auth.users.id, so the user id is the
    // seller id with no lookup. If that ever stops being true, this is the one
    // place that has to change.
    request.auth = { sellerId: data.user.id, accessToken, db };

    next();
  } catch (error) {
    next(error);
  }
}

/** Narrows `request.auth` for handlers mounted behind `authenticate`. */
export function requireAuth(request: Request): AuthenticatedContext {
  if (!request.auth) {
    throw new UnauthorizedError();
  }

  return request.auth;
}
