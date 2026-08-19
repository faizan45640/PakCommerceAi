/**
 * Typed errors that carry an HTTP status.
 *
 * Handlers throw these; one error-handling middleware turns them into responses.
 * That keeps status codes out of the business logic and gives every error the
 * same JSON shape, so the dashboard can rely on it.
 */

export class HttpError extends Error {
  readonly status: number;
  /** Machine-readable, for clients that need to branch on the reason. */
  readonly code: string;
  /** Field-level detail. Only ever set for validation failures. */
  readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/** The request body or query did not match its contract. */
export class BadRequestError extends HttpError {
  constructor(message: string, details?: unknown) {
    super(400, "bad_request", message, details);
  }
}

/** No usable credentials. Distinct from "you may not have this". */
export class UnauthorizedError extends HttpError {
  constructor(message = "Authentication required.") {
    super(401, "unauthorized", message);
  }
}

/**
 * The resource does not exist **for this seller**.
 *
 * Deliberately used where another system might return 403. RLS makes another
 * seller's rows invisible rather than forbidden, and answering "forbidden" would
 * confirm the id exists - which is exactly what someone probing ids wants to
 * learn. Absent and not-yours are reported identically.
 */
export class NotFoundError extends HttpError {
  constructor(message = "Not found.") {
    super(404, "not_found", message);
  }
}

/** A valid request the system cannot satisfy yet. */
export class NotImplementedError extends HttpError {
  constructor(message: string) {
    super(501, "not_implemented", message);
  }
}
