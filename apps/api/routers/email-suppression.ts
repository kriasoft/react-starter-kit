import { TRPCError } from "@trpc/server";
import { z } from "zod";

import {
  isEmailSuppressed,
  readUnsubscribeToken,
  setEmailSuppressed,
} from "../lib/email-suppression.js";
import { publicProcedure, router } from "../lib/trpc.js";

/**
 * For people without an account: the token from an email stands in for a session.
 * It alone names the address and the category, so never take either as input.
 */
const unsubscribeProcedure = publicProcedure
  // The longest address makes a token of about 630 characters
  .input(z.object({ token: z.string().max(1000) }))
  .use(async ({ ctx, input, next }) => {
    const suppressionKey = await readUnsubscribeToken(
      ctx.env.BETTER_AUTH_SECRET,
      input.token,
    );
    if (!suppressionKey) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "This unsubscribe link is not valid",
      });
    }
    return next({ ctx: { suppressionKey } });
  });

// Both answer with the category, which picks the text of the page.
export const emailSuppressionRouter = router({
  // A query, so opening the link changes nothing: mail scanners open links too.
  get: unsubscribeProcedure.query(async ({ ctx }) => ({
    ...ctx.suppressionKey,
    isSuppressed: await isEmailSuppressed(ctx.db, ctx.suppressionKey),
  })),

  set: unsubscribeProcedure
    .input(z.object({ isSuppressed: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      await setEmailSuppressed(ctx.db, ctx.suppressionKey, input.isSuppressed);
      return { ...ctx.suppressionKey, isSuppressed: input.isSuppressed };
    }),
});
