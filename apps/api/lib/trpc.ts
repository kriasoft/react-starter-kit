import { initTRPC, TRPCError, type TRPCProcedureBuilder } from "@trpc/server";
import { flattenError, z, ZodError } from "zod";

import type { TRPCContext } from "./context.js";
import { findMemberRole } from "./membership.js";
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

/**
 * For data scoped to an organization named by `input.organizationId`. Checks the
 * caller's membership before the handler runs, and passes the verified
 * `organizationId` and `role` on in `ctx`. Handlers must scope every read and
 * write by `ctx.organizationId`, never by the input: a `.input()` added further
 * down the chain replaces the input's value, but not the one checked here.
 */
export const organizationProcedure = protectedProcedure
  .input(z.object({ organizationId: z.string().min(1) }))
  .use(async ({ ctx, input, next }) => {
    const role = await findMemberRole(
      ctx.db,
      input.organizationId,
      ctx.user.id,
    );
    if (!role) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "Not a member of this organization",
      });
    }
    return next({
      ctx: { ...ctx, organizationId: input.organizationId, role },
    });
  });
