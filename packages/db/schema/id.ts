// Prefixed random ID generation for entity tables.
// Format: {prefix}_{body} e.g. "usr_ght4k2jxm7pqbv01" (20 chars total)
// See docs/specs/prefixed-ids.md and docs/adr/0011-prefixed-random-ids.md.

import { customAlphabet } from "nanoid";

// Draws no randomness until called: Workers forbid crypto.getRandomValues in global scope.
const randomBody = customAlphabet("0123456789abcdefghijklmnopqrstuvwxyz", 16);

// Keys are Better Auth's internal model names (not table names).
// "account" maps to the "identity" table via account.modelName config.
const AUTH_PREFIX = {
  user: "usr",
  session: "ses",
  account: "idn", // "identity" table — avoids confusion with user/billing account
  verification: "vfy",
  organization: "org",
  member: "mem",
  invitation: "inv",
  passkey: "pky",
  subscription: "sub",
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

/** Generate a prefixed ID for non-auth tables (e.g. `newId("upl")`) */
export function newId(prefix: string): string {
  if (!/^[a-z]{3}$/.test(prefix)) {
    throw new Error(
      `ID prefix must be exactly 3 lowercase letters, got "${prefix}"`,
    );
  }
  return `${prefix}_${randomBody()}`;
}
