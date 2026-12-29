// Prefixed random ID generation for entity tables.
// Format: {prefix}_{body} e.g. "usr_ght4k2jxm7pqbv01"
// See docs/specs/prefixed-ids.md and docs/adr/0011-prefixed-random-ids.md.

import { customAlphabet } from "nanoid";

// Draws no randomness until called: Workers forbid crypto.getRandomValues in global scope.
const randomBody = customAlphabet("0123456789abcdefghijklmnopqrstuvwxyz", 16);

// Keys are the Better Auth model names that generateId receives. Never change the prefix
// of a model that has rows: one entity would then have two.
const AUTH_PREFIX = {
  user: "usr",
  session: "ses",
  account: "acc",
  verification: "vfy",
  organization: "org",
  member: "mem",
  invitation: "inv",
  passkey: "pky",
  subscription: "sub",
  jwks: "jwk",
  oauthClient: "oaclient",
  oauthResource: "oaresource",
  oauthClientResource: "oalink",
  oauthConsent: "oaconsent",
  oauthRefreshToken: "oarefresh",
  oauthAccessToken: "oaaccess",
  oauthClientAssertion: "oaassertion",
} as const;

export type AuthModel = keyof typeof AUTH_PREFIX;

/** Generate a prefixed ID for a Better Auth model (e.g. `"user"` → `"usr_..."`) */
export function newAuthId(model: AuthModel): string {
  // hasOwn rejects inherited keys such as "toString" from untyped callers.
  if (!Object.hasOwn(AUTH_PREFIX, model)) {
    throw new Error(
      `Unknown auth model "${String(model)}". Add it to AUTH_PREFIX in packages/db/schema/id.ts`,
    );
  }
  return newId(AUTH_PREFIX[model]);
}

/**
 * Generate a prefixed ID for a table of your own (e.g. `newId("invoice")`).
 *
 * Takes the prefix itself, not a model name: users are `newAuthId("user")`.
 */
export function newId(prefix: string): string {
  if (!/^[a-z]{3,12}$/.test(prefix)) {
    throw new Error(
      `ID prefix must be 3 to 12 lowercase letters, got "${prefix}"`,
    );
  }
  return `${prefix}_${randomBody()}`;
}
