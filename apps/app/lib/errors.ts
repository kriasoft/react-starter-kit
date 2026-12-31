import { msg } from "@lingui/core/macro";

import { getUiMessage, type UiMessage } from "./i18n";

// HTTP status of an error, or of the nearest cause that has one
export function getErrorStatus(error: unknown): number | undefined {
  // Causes can be circular
  const seen = new Set<unknown>();
  let current = error;

  while (current && typeof current === "object" && !seen.has(current)) {
    seen.add(current);

    const err = current as Record<string, unknown>;
    // Better Auth
    if (typeof err.status === "number") return err.status;
    // tRPC
    const data = err.data as { httpStatus?: unknown } | undefined;
    if (typeof data?.httpStatus === "number") return data.httpStatus;
    // tRPC, when the response is not a tRPC error. Read after `data`, because
    // a batch with mixed results has the status 207.
    const meta = err.meta as { response?: { status?: unknown } } | undefined;
    if (typeof meta?.response?.status === "number") return meta.response.status;

    current = err.cause;
  }

  return undefined;
}

// Whether the error means the user is not signed in (401).
// Excludes 403, which means the request is forbidden, not that sign-in is missing.
export function isUnauthenticatedError(error: unknown): boolean {
  return getErrorStatus(error) === 401;
}

// 401, 403 and 409 answer about access. Retrying cannot change that.
export function isDeniedError(error: unknown): boolean {
  const status = getErrorStatus(error);
  return status === 401 || status === 403 || status === 409;
}

// `retry` for queries: up to three times, except after a denial. Queries infer their
// error type from this, so `unknown` would stop `if (error)` from narrowing their data.
export function retryUnlessDenied(failureCount: number, error: Error): boolean {
  if (isDeniedError(error)) return false;
  return failureCount < 3;
}

// Whether the import of a page failed, such as when a deploy replaced its bundle. Only
// the message tells: from Chrome, Firefox, Safari, then Vite for the page's stylesheet.
export function isModuleLoadError(error: unknown): boolean {
  return (
    error instanceof Error &&
    /^(Failed to fetch|error loading) dynamically imported module|^Importing a module script failed|^Unable to preload CSS/.test(
      error.message,
    )
  );
}

// Safely extract message from any thrown value
export function getErrorMessage(error: unknown): UiMessage {
  if (error instanceof Error) return getUiMessage(error);
  if (typeof error === "string") return error;
  // Response objects (fetch API)
  if (error && typeof error === "object" && "statusText" in error) {
    const { statusText } = error;
    if (typeof statusText === "string" && statusText) return statusText;
  }
  return msg`An unexpected error occurred`;
}
