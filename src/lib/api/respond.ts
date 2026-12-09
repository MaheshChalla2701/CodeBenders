import { NextResponse } from "next/server";
import { ServiceError, type ServiceErrorCode } from "@/lib/services/errors";

export const GENERIC_ERROR_MESSAGE = "Something went wrong. Please try again.";

type EnvelopeCode =
  | ServiceErrorCode
  | "FORBIDDEN"
  | "BAD_REQUEST"
  | "PAYLOAD_TOO_LARGE"
  | "INTERNAL_ERROR";

const STATUS_BY_CODE: Record<EnvelopeCode, number> = {
  VALIDATION_ERROR: 400,
  BAD_REQUEST: 400,
  PAYLOAD_TOO_LARGE: 413,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  DOMAIN_RULE: 422,
  SERVICE_UNAVAILABLE: 503,
  INTERNAL_ERROR: 500,
};

export function jsonResponse(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "Content-Type": "application/json",
    },
  });
}

export function errorResponse(
  code: EnvelopeCode,
  message: string,
  fields?: Record<string, string[]>,
): NextResponse {
  return jsonResponse(
    {
      success: false,
      error: fields ? { code, message, fields } : { code, message },
    },
    STATUS_BY_CODE[code],
  );
}

/**
 * Maps any thrown value to the envelope. Unknown errors become a generic 500 with no detail.
 */
export function serviceErrorResponse(error: unknown): NextResponse {
  if (error instanceof ServiceError) {
    return errorResponse(error.code, error.message, error.fields);
  }
  return errorResponse("INTERNAL_ERROR", GENERIC_ERROR_MESSAGE);
}

function isLocalOrigin(origin: string): boolean {
  try {
    const { protocol, hostname, port } = new URL(origin);
    return (
      protocol === "http:" &&
      port === "3000" &&
      (hostname === "localhost" || hostname === "127.0.0.1")
    );
  } catch {
    return false;
  }
}

function normalizeOrigin(rawValue: string): string | null {
  const trimmed = rawValue.trim().replace(/^(['"])(.*)\1$/, "$2").trim();
  if (!trimmed) return null;

  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)
    ? trimmed
    : /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(trimmed)
      ? `http://${trimmed}`
      : `https://${trimmed}`;

  try {
    return new URL(withScheme).origin;
  } catch {
    return null;
  }
}

function isConfiguredOrigin(origin: string): boolean {
  const rawEntries = [
    ...(process.env.APP_ORIGINS ?? "").split(","),
    ...(process.env.APP_ORIGIN ?? "").split(","),
    process.env.VERCEL_URL ?? "",
    process.env.VERCEL_BRANCH_URL ?? "",
    process.env.VERCEL_PROJECT_PRODUCTION_URL ?? "",
  ];
  const allowedOrigins = rawEntries
    .map(normalizeOrigin)
    .filter((value): value is string => value !== null);

  try {
    const requestOrigin = new URL(origin).origin;
    return allowedOrigins.includes(requestOrigin);
  } catch {
    return false;
  }
}

function firstHeaderValue(request: Request, name: string): string | null {
  const raw = request.headers.get(name);
  if (!raw) return null;
  const first = raw.split(",")[0]?.trim();
  return first || null;
}

function isSameHostOrigin(request: Request, origin: string): boolean {
  const secFetchSite = request.headers.get("sec-fetch-site")?.trim().toLowerCase();
  if (secFetchSite === "cross-site") return false;

  const requestHost =
    firstHeaderValue(request, "x-forwarded-host") ??
    firstHeaderValue(request, "host");
  if (!requestHost || /[\s/@\\]/.test(requestHost)) return false;

  const forwardedProto = firstHeaderValue(request, "x-forwarded-proto");
  let requestProtocol: string;
  if (forwardedProto) {
    requestProtocol = forwardedProto.replace(/:$/, "").toLowerCase();
    if (requestProtocol !== "http" && requestProtocol !== "https") return false;
  } else {
    try {
      requestProtocol = new URL(request.url).protocol.replace(/:$/, "");
    } catch {
      return false;
    }
  }

  try {
    const requestOrigin = new URL(`${requestProtocol}://${requestHost}`).origin;
    return new URL(origin).origin === requestOrigin;
  } catch {
    return false;
  }
}

/**
 * True when the request carries an Origin header outside localhost, same-host, or configured app origins.
 */
export function isForbiddenOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  return (
    origin !== null &&
    !isLocalOrigin(origin) &&
    !isSameHostOrigin(request, origin) &&
    !isConfiguredOrigin(origin)
  );
}

export function forbiddenResponse(): NextResponse {
  return errorResponse("FORBIDDEN", "Request origin is not allowed.");
}

export type JsonBodyResult = { ok: true; body: unknown } | { ok: false; response: NextResponse };

export async function readJsonBody(request: Request): Promise<JsonBodyResult> {
  try {
    const contentLength = Number(request.headers.get("content-length") ?? "0");
    if (Number.isFinite(contentLength) && contentLength > 1_000_000) {
      return {
        ok: false,
        response: errorResponse("PAYLOAD_TOO_LARGE", "Request body must be 1 MB or smaller."),
      };
    }
    const text = await request.text();
    if (text.length > 1_000_000) {
      return {
        ok: false,
        response: errorResponse("PAYLOAD_TOO_LARGE", "Request body must be 1 MB or smaller."),
      };
    }
    return { ok: true, body: JSON.parse(text) as unknown };
  } catch {
    return {
      ok: false,
      response: errorResponse("BAD_REQUEST", "Request body must be valid JSON."),
    };
  }
}

/**
 * Converts Zod issues into a field -> messages map for the VALIDATION_ERROR envelope.
 */
export function fieldErrorsFrom(issues: ReadonlyArray<{ path: PropertyKey[]; message: string }>): Record<string, string[]> {
  const fields: Record<string, string[]> = {};
  for (const issue of issues) {
    const key = issue.path.map(String).join(".") || "_";
    (fields[key] ??= []).push(issue.message);
  }
  return fields;
}
