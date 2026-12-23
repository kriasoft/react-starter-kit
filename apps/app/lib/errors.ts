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

// Safely extract message from any thrown value
export function getErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  // Response objects (fetch API)
  if (error && typeof error === "object" && "statusText" in error) {
    const { statusText } = error;
    if (typeof statusText === "string" && statusText) return statusText;
  }
  return "An unexpected error occurred";
}
