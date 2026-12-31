import { TRPCError } from "@trpc/server";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import type { TRPCContext } from "./context";
import { publicProcedure, RefusalError, router } from "./trpc";

const testRouter = router({
  crash: publicProcedure.query(() => {
    throw new Error("Failed query: select SECRET");
  }),
  invalidOutput: publicProcedure
    .output(z.object({ SECRET: z.string() }))
    .query(() => ({}) as { SECRET: string }),
  forbidden: publicProcedure.query(() => {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Not a member",
      cause: z.object({ SECRET: z.string() }).safeParse({}).error,
    });
  }),
  refused: publicProcedure.query(() => {
    throw new RefusalError({
      code: "FORBIDDEN",
      reason: "SOLE_OWNER",
      message: "Not on Sundays",
    });
  }),
  invalidInput: publicProcedure
    .input(z.object({ title: z.string() }))
    .query(() => "ok"),
});

async function errorFrom(procedure: keyof typeof testRouter) {
  const response = await fetchRequestHandler({
    req: new Request(`https://example.com/${procedure}?input={}`),
    router: testRouter,
    endpoint: "/",
    createContext: () => ({}) as TRPCContext,
  });
  const { error } = (await response.json()) as {
    error: {
      message: string;
      data: {
        code: string;
        reason: string | null;
        zodError: { fieldErrors: object } | null;
      };
    };
  };
  return error;
}

describe("error responses", () => {
  it.each(["crash", "invalidOutput"] as const)(
    "hide the details of an internal error (%s)",
    async (procedure) => {
      const error = await errorFrom(procedure);

      expect(error.message).toBe("Internal Server Error");
      expect(error.data.code).toBe("INTERNAL_SERVER_ERROR");
      expect(error.data.zodError).toBeNull();
      expect(JSON.stringify(error)).not.toContain("SECRET");
    },
  );

  it("keep only the message of other errors", async () => {
    const error = await errorFrom("forbidden");

    expect(error.message).toBe("Not a member");
    expect(error.data.reason).toBeNull();
    expect(error.data.zodError).toBeNull();
    expect(error.data).not.toHaveProperty("stack");
  });

  it("say the reason of a refusal", async () => {
    expect((await errorFrom("refused")).data).toMatchObject({
      code: "FORBIDDEN",
      reason: "SOLE_OWNER",
    });
  });

  it("keep input validation details", async () => {
    const error = await errorFrom("invalidInput");

    expect(error.data.zodError?.fieldErrors).toHaveProperty("title");
  });
});
