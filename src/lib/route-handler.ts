import { NextResponse } from "next/server";
import { randomUUID } from "crypto";
import {
  StructuredLogger,
  createRequestLogger,
  logAPIResponse,
} from "./logging";
import type { NextRequest } from "next/server";
import { readConvexError } from "../../shared/convex-error.mjs";

function normalizeErrorStatus(message: string) {
  const lower = message.toLowerCase();

  if (message.startsWith("AUTH_NOT_SIGNED_IN")) return 401;
  if (message.startsWith("AUTH_EMAIL_UNVERIFIED")) return 403;
  if (message.startsWith("AUTH_NO_SCHOOL")) return 403;
  if (message.startsWith("IDENTITY_NOT_INVITED")) return 403;
  if (message.startsWith("IDENTITY_EMAIL_IN_USE")) return 409;
  if (message.startsWith("AUTH_NO_ACCESS")) return 403;
  if (message.startsWith("AUTH_OPERATOR_MANAGE_REQUIRED")) return 403;
  if (message.startsWith("AUTH_OPERATOR_SESSION_INVALID")) return 403;
  if (message.startsWith("AUTH_OPERATOR_REQUIRED")) return 403;
  if (message.startsWith("AUTH_SCHOOL_ADMIN_REQUIRED")) return 403;
  if (message.startsWith("AUTH_SECRET_MANAGE_REQUIRED")) return 403;
  if (message.startsWith("AUTH_ORG_INACTIVE")) return 403;
  if (message.startsWith("AUTH_MISCONFIGURED")) return 500;
  if (message.startsWith("AUTH_PROFILE_UNAVAILABLE")) return 500;
  if (message.startsWith("AUTH_BOOTSTRAP_FAILED")) return 500;
  if (message.startsWith("INVITATION_EXPIRED")) return 410;
  if (
    message.startsWith("INVITATION_INVALID") ||
    message.startsWith("INVITATION_SCHOOL_UNAVAILABLE")
  )
    return 404;
  if (message.startsWith("INVITATION_EMAIL_FAILED")) return 502;
  if (message.startsWith("INTEGRATION_RATE_LIMITED")) return 429;
  // A mailbox Spectra may not read, or a connection that ended: the person's to fix.
  if (message.startsWith("MAIL_NOT_ON") || message.startsWith("MAIL_SEND_ONLY")) return 403;
  if (message.startsWith("CONNECTION_NOT_FOUND")) return 404;
  // Work on the person's computer from a device it didn't let in.
  if (message.startsWith("NOT_LET_IN")) return 403;
  if (message.startsWith("CONNECTION_REVOKED")) return 409;
  if (message.startsWith("QUIZ_PRACTICE_NOT_PUBLISHED:")) return 409;
  // ManageBac refused the key: the administrator's to correct, not a server failure.
  if (
    message.startsWith("INTEGRATION_KEY_REFUSED") ||
    message.startsWith("INTEGRATION_CREDENTIAL_REJECTED")
  )
    return 422;
  if (
    message.startsWith("INTEGRATION_NOT_READY") ||
    message.startsWith("INTEGRATION_CAPABILITY_REQUIRED") ||
    message.startsWith("INTEGRATION_SYNC_BUSY") ||
    message.startsWith("INTEGRATION_SYNC_FENCED") ||
    message.startsWith("INTEGRATION_SELECTION_CHANGED")
  )
    return 409;
  if (lower.includes("unauthorized") || lower.includes("sign in")) return 401;
  if (lower.includes("super admin")) return 403;
  if (
    lower.includes("only admin") ||
    lower.includes("only teacher") ||
    lower.includes("permission")
  )
    return 403;
  if (lower.includes("not found")) return 404;
  if (
    lower.includes("source_changed") ||
    lower.includes("version_stale") ||
    lower.includes("conflict")
  )
    return 409;
  if (lower.includes("required") || lower.includes("invalid")) return 400;
  // A coded refusal that also carries a sentence ("CODE: what happened") is
  // written for the user. Its code names the kind of refusal; without this it
  // fell through to 500 and the user read "check your connection" instead.
  const worded = message.match(/^([A-Z][A-Z0-9_]+):\s*\S/);
  if (worded) {
    if (/_NOT_FOUND$/.test(worded[1])) return 404;
    if (/_FORBIDDEN$/.test(worded[1])) return 403;
    if (/_STOPPED$/.test(worded[1])) return 503;
    if (/_(UNAVAILABLE|MISMATCH|LOCKED|CONFLICT|CLOSED)$/.test(worded[1])) return 409;
  }
  return 500;
}

/** User-facing 500 copy. Internal details stay in logs, never in `error.message`. */
export const PUBLIC_SERVER_FAILURE =
  "Spectra could not finish this request. Check your connection, then try again.";

/** The HTTP status for a thrown error, read through Convex's frame and
 * production redaction. Routes that answer in plain text use the same mapping
 * as JSON routes. */
export function errorStatus(error: unknown) {
  return normalizeErrorStatus(readConvexError(error).message);
}

/** A fault in the program or the connection. Its text can quote what it failed
 * on, a header with a key in it for one, so it is never read out. */
const isFault = (error: unknown) =>
  error instanceof TypeError || error instanceof RangeError || error instanceof ReferenceError || error instanceof SyntaxError ||
  (error instanceof Error && "code" in error && /^(?:E[A-Z]|ERR_|UND_ERR)/.test(String(error.code)));

/** What an error says, for an answer people read: a fault is never quoted. */
export const errorWords = (error: unknown, otherwise: string) => (error instanceof Error && !isFault(error) ? error.message : otherwise);

function parseCodeAndMessage(normalized: string) {
  const [prefix, ...rest] = normalized.split(":");
  if (/^[A-Z0-9_]+$/.test(prefix) && rest.length > 0) {
    return {
      code: prefix,
      message: rest.join(":").trim(),
    };
  }
  return {
    code: "INTERNAL_ERROR",
    message: normalized,
  };
}

export async function withRouteErrorHandling<T>(
  handler: (logger: StructuredLogger) => Promise<T>,
  request?: NextRequest,
) {
  const startTime = Date.now();
  const logger = request
    ? createRequestLogger(request)
    : new StructuredLogger({
        requestId: randomUUID().slice(0, 8),
        path: "unknown",
        method: "unknown",
      });

  try {
    const result = await handler(logger);
    const status = result instanceof Response ? result.status : 200;

    // Log successful completion for API routes
    if (request) {
      logAPIResponse({
        logger,
        status,
        duration: Date.now() - startTime,
      });
    }

    return result;
  } catch (error) {
    const rawMessage =
      error instanceof Error ? error.message : PUBLIC_SERVER_FAILURE;
    const unwrapped =
      error instanceof Error ? readConvexError(error).message : rawMessage;
    const fault = isFault(error);
    const status = fault ? 500 : normalizeErrorStatus(unwrapped);
    const { code, message } = fault ? { code: "INTERNAL_ERROR", message: "" } : parseCodeAndMessage(unwrapped);
    const safeMessage = status >= 500 && status !== 503 ? PUBLIC_SERVER_FAILURE : message;
    const requestId = logger.context.requestId || randomUUID().slice(0, 8);

    // Log the error with structured logger
    logAPIResponse({
      logger,
      status,
      duration: Date.now() - startTime,
      error: error instanceof Error ? error : new Error(rawMessage),
    });

    return NextResponse.json(
      {
        ok: false,
        error: {
          code,
          message: safeMessage,
          status,
          requestId,
        },
      },
      { status },
    );
  }
}
