import { initTRPC, TRPCError } from "@trpc/server";
import type { ORGANIZATION_ERROR_CODES } from "better-auth/client/plugins";
import { flattenError, z, ZodError } from "zod";

import type { TRPCContext } from "./context.js";
import type { ApiErrorCode } from "./error-codes.js";
import { findMemberRole } from "./membership.js";
import { ANOTHER_USER_SIGNED_IN, isForAnotherUser } from "./middleware.js";

/** Our own codes, and Better Auth's where one means the same. */
type RefusalReason = ApiErrorCode | keyof typeof ORGANIZATION_ERROR_CODES;

/**
 * A refusal that the app words itself. tRPC's `code` is only a kind of error, such as
 * `FORBIDDEN`, so `reason` says which one it is. The app gets it as `error.data.reason`.
 */
export class RefusalError extends TRPCError {
  readonly reason: RefusalReason;

  constructor(options: {
    code: TRPCError["code"];
    reason: RefusalReason;
    message: string;
  }) {
    super(options);
    this.reason = options.reason;
  }
}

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
        reason: error instanceof RefusalError ? error.reason : null,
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

export const protectedProcedure = publicProcedure.use(({ ctx, next }) => {
  if (!ctx.session || !ctx.user) {
    throw new TRPCError({
      code: "UNAUTHORIZED",
      message: "Authentication required",
    });
  }
  if (isForAnotherUser(ctx.req.headers, ctx.user.id)) {
    const { code: reason, message } = ANOTHER_USER_SIGNED_IN;
    throw new RefusalError({ code: "CONFLICT", reason, message });
  }
  // tRPC merges the returned context into the caller's, so only the narrowed
  // fields are passed.
  return next({ ctx: { session: ctx.session, user: ctx.user } });
});

/**
 * Checks that the caller is a member of `input.organizationId` before the handler
 * runs, and passes the checked `organizationId` and `memberRole` in `ctx`. Scope
 * reads and writes by `ctx.organizationId`, not the input: a `.input()` added
 * later can overwrite a field with the same name.
 */
export const organizationProcedure = protectedProcedure
  .input(z.object({ organizationId: z.string().min(1) }))
  .use(async ({ ctx, input, next }) => {
    const memberRole = await findMemberRole(
      ctx.db,
      input.organizationId,
      ctx.user.id,
    );
    if (!memberRole) {
      throw new RefusalError({
        code: "FORBIDDEN",
        reason: "YOU_ARE_NOT_A_MEMBER_OF_THIS_ORGANIZATION",
        message: "Not a member of this workspace",
      });
    }
    return next({
      ctx: { organizationId: input.organizationId, memberRole },
    });
  });
