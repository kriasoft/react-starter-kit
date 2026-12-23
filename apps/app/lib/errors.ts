// HTTP status of an error, or of the nearest cause that has one.
// `seen` guards against circular causes.
export function getErrorStatus(
  error: unknown,
  seen = new WeakSet<object>(),
): number | undefined {
  if (!error || typeof error !== "object") return undefined;
  if (seen.has(error)) return undefined;
  seen.add(error);

  const err = error as Record<string, unknown>;
  // Better Auth
  if (typeof err.status === "number") return err.status;
  const response = err.response as { status?: unknown } | undefined;
  if (typeof response?.status === "number") return response.status;
  // tRPC
  const data = err.data as { httpStatus?: unknown } | undefined;
  if (typeof data?.httpStatus === "number") return data.httpStatus;
  if (err.cause) return getErrorStatus(err.cause, seen);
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
