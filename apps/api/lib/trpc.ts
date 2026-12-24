import { initTRPC, TRPCError, type TRPCProcedureBuilder } from "@trpc/server";
import { flattenError, ZodError } from "zod";

import type { TRPCContext } from "./context.js";
import { ANOTHER_USER_MESSAGE, isForAnotherUser } from "./middleware.js";

const t = initTRPC.context<TRPCContext>().create({
  // Keeps stack traces out of responses. Explicit because the default depends on
  // NODE_ENV, which Workers don't set.
  isDev: false,
  errorFormatter({ shape, error }) {
    return {
      ...shape,
      // tRPC gives unexpected exceptions this code and keeps their messages,
      // which can hold SQL and its parameters.
      message:
        error.code === "INTERNAL_SERVER_ERROR"
          ? "Internal Server Error"
          : shape.message,
      data: {
        ...shape.data,
        // Failed input validation has this code. Other Zod errors can describe
        // internal data.
        zodError:
          error.code === "BAD_REQUEST" && error.cause instanceof ZodError
            ? flattenError(error.cause)
            : null,
      },
    };
  },
});

export const router = t.router;
export const publicProcedure = t.procedure;
export const createCallerFactory = t.createCallerFactory;

// Derive type from publicProcedure to stay in sync with initTRPC config.
// Explicit annotation required to avoid TS2742 (non-portable inferred type).
type ProtectedProcedure =
  typeof publicProcedure extends TRPCProcedureBuilder<
    infer TContext,
    infer TMeta,
    infer _TContextOverrides,
    infer TInputIn,
    infer TInputOut,
    infer TOutputIn,
    infer TOutputOut,
    infer TCaller
  >
    ? TRPCProcedureBuilder<
        TContext,
        TMeta,
        {
          session: NonNullable<TRPCContext["session"]>;
          user: NonNullable<TRPCContext["user"]>;
        },
        TInputIn,
        TInputOut,
        TOutputIn,
        TOutputOut,
        TCaller
      >
    : never;

export const protectedProcedure: ProtectedProcedure = t.procedure.use(
  ({ ctx, next }) => {
    if (!ctx.session || !ctx.user) {
      throw new TRPCError({
        code: "UNAUTHORIZED",
        message: "Authentication required",
      });
    }
    if (isForAnotherUser(ctx.req.headers, ctx.user.id)) {
      throw new TRPCError({ code: "CONFLICT", message: ANOTHER_USER_MESSAGE });
    }
    return next({
      ctx: {
        ...ctx,
        session: ctx.session,
        user: ctx.user,
      },
    });
  },
);
