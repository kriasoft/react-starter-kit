/**
 * @file Better Auth client instance.
 *
 * Do not use auth.useSession() directly - use TanStack Query wrappers
 * from lib/queries/session.ts to ensure proper caching and consistency.
 */

import { passkeyClient } from "@better-auth/passkey/client";
import { STRIPE_ERROR_CODES, stripeClient } from "@better-auth/stripe/client";
import { parseJSON } from "better-auth/client";
import {
  anonymousClient,
  emailOTPClient,
  ORGANIZATION_ERROR_CODES,
  organizationClient,
} from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

import { authConfig } from "./auth-config";

const baseURL =
  typeof window !== "undefined"
    ? window.location.origin
    : "http://localhost:5173";

/** Better Auth's error texts by code, which the pages show. */
const providerMessages = new Map(
  [
    ...Object.values(ORGANIZATION_ERROR_CODES),
    ...Object.values(STRIPE_ERROR_CODES),
  ].map(({ code, message }): [string, string] => [code, message]),
);

/**
 * Calls an organization a workspace in an error of Better Auth. The API reuses some of
 * its codes with a text of its own, which stays as it is.
 */
async function rewordError(response: Response): Promise<Response> {
  if (response.ok) return response;
  const body: { code?: string; message?: string } | null = await response
    .clone()
    .json()
    .catch(() => null);
  if (!body?.code || !body.message) return response;
  if (providerMessages.get(body.code) !== body.message) return response;

  const message = body.message
    .replace(/\ban organization\b/g, "a workspace")
    .replace(/\borganization/g, "workspace")
    .replace(/\bOrganization/g, "Workspace");
  if (message === body.message) return response;
  return new Response(JSON.stringify({ ...body, message }), response);
}

export const auth = createAuthClient({
  baseURL: baseURL + authConfig.api.basePath,
  fetchOptions: {
    // Not `onError`, which gets a copy of the error
    onResponse: ({ response }) => rewordError(response),
    // By default, any ISO timestamp becomes a `Date`, even a user's name, which crashes
    // the pages that show it. Convert only fields named like dates: Better Auth's types
    // and its session expiry check need those to be a `Date`.
    // Remove when fixed upstream: https://github.com/better-auth/better-auth/issues/12878
    jsonParser: (text) =>
      parseJSON(text, {
        parseDates: false,
        reviver: (key, value: unknown) =>
          /(At|Start|End)$/.test(key) &&
          typeof value === "string" &&
          /^\d{4}-\d\d-\d\dT/.test(value)
            ? new Date(value)
            : value,
      }),
  },
  plugins: [
    anonymousClient(),
    emailOTPClient(),
    organizationClient(),
    passkeyClient(),
    stripeClient({ subscription: true }),
  ],
});

// Inferred types from configured instance - includes plugin extensions
// $Infer.Session is the full response shape { user, session }
type SessionResponse = typeof auth.$Infer.Session;
export type User = SessionResponse["user"];
export type Session = SessionResponse["session"];
