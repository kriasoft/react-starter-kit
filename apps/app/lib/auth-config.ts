import { z } from "zod";

// Social providers come from `config.socialProviders`, which is derived from
// server credentials. Keeping a client-side copy would let the two drift.
export const authConfig = {
  api: {
    basePath: "/api/auth",
  },

  errors: {
    networkError: "Network error. Please check your connection and try again.",
    passkeyNotSupported: "Your browser doesn't support passkeys.",
    genericError: "Something went wrong. Please try again.",
  },
} as const;

// Returns `url` if it is a root-relative path, "/" otherwise. Backslashes and
// control characters are refused too: browsers read `\` as `/` and drop tabs
// and newlines, so either could turn a path into another host.
export function getSafeRedirectUrl(url: unknown): string {
  return typeof url === "string" &&
    url.startsWith("/") &&
    !url.startsWith("//") &&
    !/[\\\p{Cc}]/u.test(url)
    ? url
    : "/";
}

/**
 * `returnTo` in the search params: the page to open once the user is signed in.
 * Consumers get a safe path, or undefined.
 */
export const returnToSearchSchema = z.object({
  returnTo: z
    .string()
    .refine((url) => getSafeRedirectUrl(url) === url)
    .optional()
    .catch(undefined),
});
