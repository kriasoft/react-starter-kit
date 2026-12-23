import { getTRPCErrorFromUnknown } from "@trpc/server";
import { DrizzleQueryError } from "drizzle-orm";
import { expect, it } from "vitest";

import { formatError } from "./format-error";

// tRPC copies the stack of the error it wraps, parameters included.
it("leaves out SQL parameters from an error wrapped by tRPC", () => {
  const queryError = new DrizzleQueryError(
    "select $1, $2",
    ["looks like\n    at a stack frame", "private@example.com"],
    new Error("Database unavailable"),
  );

  const text = formatError(getTRPCErrorFromUnknown(queryError));

  expect(text).toMatch(/select \$1, \$2\n\[SQL parameters redacted\]\n +at /);
  expect(text).toContain("Database unavailable");
  expect(text).not.toContain("private@example.com");
});
