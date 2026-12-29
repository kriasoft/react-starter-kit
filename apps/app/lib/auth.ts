/**
 * @file Better Auth client instance.
 *
 * Do not use auth.useSession() directly - use TanStack Query wrappers
 * from lib/queries/session.ts to ensure proper caching and consistency.
 */

import { passkeyClient } from "@better-auth/passkey/client";
import { stripeClient } from "@better-auth/stripe/client";
import { parseJSON } from "better-auth/client";
import {
  anonymousClient,
  emailOTPClient,
  organizationClient,
} from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

import { authConfig } from "./auth-config";

const baseURL =
  typeof window !== "undefined"
    ? window.location.origin
    : "http://localhost:5173";

export const auth = createAuthClient({
  baseURL: baseURL + authConfig.api.basePath,
  fetchOptions: {
    // By default, any text that is an ISO timestamp becomes a `Date`, even a name, and
    // breaks the pages that show it. So the field must be one for dates too, such as
    // `createdAt` or `periodEnd`.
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
