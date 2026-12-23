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
    const response = err.response as { status?: unknown } | undefined;
    if (typeof response?.status === "number") return response.status;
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
// Excludes 403: the user is signed in but lacks permission.
export function isUnauthenticatedError(error: unknown): boolean {
  // Also covers tRPC errors that carry a code but no HTTP status
  if (error && typeof error === "object" && "data" in error) {
    const data = (error as { data?: { code?: string } }).data;
    if (data?.code === "UNAUTHORIZED") return true;
  }
  return getErrorStatus(error) === 401;
}

// Safely extract message from any thrown value
export function getErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  // Response objects (fetch API)
  if (error && typeof error === "object" && "statusText" in error) {
    const statusText = (error as { statusText?: string }).statusText;
    if (statusText) return statusText;
  }
  return "An unexpected error occurred";
}
