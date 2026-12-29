/**
 * @file The limit for a user's name, which Better Auth does not have. In database
 * hooks, which every sign-in method and endpoint passes.
 */

import { MAX_USER_NAME_LENGTH } from "@repo/core";
import type { BetterAuthOptions } from "better-auth";
import { APIError } from "better-auth/api";

type UserHooks = NonNullable<
  NonNullable<BetterAuthOptions["databaseHooks"]>["user"]
>;

/** Keeps whole characters, such as an emoji made of several code points. */
function shorten(name: string) {
  let short = "";
  for (const { segment } of new Intl.Segmenter().segment(name)) {
    if (short.length + segment.length > MAX_USER_NAME_LENGTH) break;
    short += segment;
  }
  return short;
}

export const userNameHooks = {
  create: {
    // Not refused: by now an emailed code is used up, and a Google name cannot be
    // changed here
    before: async ({ name }) => ({ data: { name: name && shorten(name) } }),
  },
  update: {
    before: async ({ name }, ctx) => {
      // Absent from an update of other fields
      if (name === undefined) return;
      // `/update-user` takes any JSON, and the driver stores it as text
      if (typeof name === "string") {
        if (name.length <= MAX_USER_NAME_LENGTH) return;
        // A longer name from before the limit, which onboarding sends trimmed
        if (name === ctx?.context.session?.user.name.trim()) return;
      }
      throw new APIError("BAD_REQUEST", {
        code: "INVALID_USER_NAME",
        message: `Enter a name of up to ${MAX_USER_NAME_LENGTH} characters`,
      });
    },
  },
} satisfies UserHooks;
