import { getTRPCErrorFromUnknown } from "@trpc/server";
import { DrizzleQueryError } from "drizzle-orm";
import { expect, it } from "vitest";

import { formatError } from "./format-error";

// tRPC copies the stack of the error it wraps, parameters included.
it("leaves out query parameters from an error wrapped by tRPC", () => {
  const query = new DrizzleQueryError(
    "select $1, $2",
    ["two\nlines", "private@example.com"],
    new Error("Database unavailable"),
  );

  const text = formatError(getTRPCErrorFromUnknown(query));

  expect(text).toMatch(/Failed query: select \$1, \$2\n +at /);
  expect(text).toContain("Database unavailable");
  expect(text).not.toContain("private@example.com");
});
