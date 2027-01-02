import { msg } from "@lingui/core/macro";
import type { useLingui } from "@lingui/react/macro";
import { TRPCClientError } from "@trpc/client";
import { expect, it } from "vitest";

import { getUiMessage } from "./error-messages";
import { i18n, UiError } from "./i18n";

const textOf = (...args: Parameters<typeof getUiMessage>) =>
  i18n.t(getUiMessage(...args));

const trpcError = (message: string, data: object) =>
  TRPCClientError.from({ error: { code: -32000, message, data } });

const generic = "Something went wrong. Please try again.";

it("says a known error of Better Auth in the app's words", () => {
  const error = {
    status: 400,
    code: "USER_IS_ALREADY_INVITED_TO_THIS_ORGANIZATION",
    message: "User is already invited to this organization",
  };
  expect(textOf(error)).toBe("User is already invited to this workspace.");
  // Without a code
  expect(textOf({ status: 401, message: "User not found" })).toMatch(
    /^You’re signed out/,
  );
});

it("knows a tRPC error by its reason, not by its kind", () => {
  const data = { code: "FORBIDDEN", httpStatus: 403 };
  expect(
    textOf(trpcError("No", { ...data, reason: "BILLING_ROLE_REQUIRED" })),
  ).toBe("Only owners and admins can manage billing.");
  expect(textOf(trpcError("No", { ...data, reason: null }))).toBe(generic);
});

it("names the values that the API sends along", () => {
  const code = "TOO_MANY_REQUESTS";
  expect(textOf({ code, retryAfterSeconds: 61 })).toBe(
    "Too many requests. Try again in 2 minutes.",
  );
  // From a firewall
  expect(textOf({ status: 429, code: "RATE_LIMITED" })).toBe(
    "Too many attempts. Please try again later.",
  );
});

it.each([
  "Failed to fetch",
  "Failed to fetch (example.com)",
  "NetworkError when attempting to fetch resource.",
  "Load failed",
  "The network connection was lost.",
])("says that there is no connection for “%s”", (text) => {
  const error = new TypeError(text);
  const expected = "Network error. Please check your connection and try again.";
  expect(textOf(error, msg`Could not open Stripe. Try again.`)).toBe(expected);
  expect(textOf(TRPCClientError.from(error))).toBe(expected);
});

it("never shows the text of an error that it does not know", () => {
  for (const error of [
    null,
    { status: 400, code: "NEW_RULE", message: "Not on Sundays" },
    { status: 500, message: "Oops" },
    // tRPC sends what is wrong with an input as JSON
    trpcError('[{"code":"too_big"}]', { code: "BAD_REQUEST", httpStatus: 400 }),
    // A page from a proxy instead of the API's answer
    TRPCClientError.from(new SyntaxError("Unexpected token '<'")),
    // A bug, not a lost connection
    new TypeError("Cannot read properties of undefined"),
  ]) {
    expect(textOf(error)).toBe(generic);
    expect(textOf(error, msg`Could not open Stripe. Try again.`)).toBe(
      "Could not open Stripe. Try again.",
    );
  }
  // It has a status, so there was an answer, whatever the text says
  expect(
    textOf(
      trpcError("Failed to fetch", {
        code: "INTERNAL_SERVER_ERROR",
        httpStatus: 500,
      }),
    ),
  ).toBe(generic);
});

it("keeps the app's own message translatable", () => {
  const message = msg`Something broke`;
  expect(getUiMessage(new UiError(message))).toEqual(message);
});

it("does not compile without `getUiMessage()`", () => {
  const show = (
    t: ReturnType<typeof useLingui>["t"],
    error: Error,
    apiError: { code: string; message: string },
  ) => [
    // @ts-expect-error -- Would show the server's text. See `lingui.d.ts`
    t(error),
    // @ts-expect-error -- The same
    t(apiError),
    // @ts-expect-error -- The same
    t(error.message),
    t(getUiMessage(error)),
  ];
  expect(show).toBeTypeOf("function");
});
