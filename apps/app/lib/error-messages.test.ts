import { msg } from "@lingui/core/macro";
import { TRPCClientError } from "@trpc/client";
import { expect, it } from "vitest";

import { getUiMessage } from "./error-messages";
import { i18n, translate, UiError } from "./i18n";

const textOf = (...args: Parameters<typeof getUiMessage>) =>
  translate(i18n, getUiMessage(...args));

const trpcError = (message: string, data: object) =>
  TRPCClientError.from({ error: { code: -32000, message, data } });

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
  expect(textOf(trpcError("Not today", { ...data, reason: null }))).toBe(
    "Not today",
  );
});

it("names the values that the API sends along", () => {
  const code = "TOO_MANY_REQUESTS";
  expect(textOf({ code, retryAfterSeconds: 61 })).toBe(
    "Too many requests. Try again in 2 minutes.",
  );
  // Such as from a firewall
  expect(textOf({ code, message: "Slow down" })).toBe("Slow down");
});

it("shows the message of an error that it does not know", () => {
  expect(textOf({ code: "NEW_RULE", message: "Not on Sundays" })).toBe(
    "Not on Sundays",
  );
  expect(textOf(new Error("Failed to fetch"))).toBe("Failed to fetch");
});

it("shows the fallback for an error that says nothing", () => {
  const generic = "Something went wrong. Please try again.";
  expect(textOf(null)).toBe(generic);
  expect(textOf({ status: 503, statusText: "Service Unavailable" })).toBe(
    generic,
  );
  expect(textOf(new Error(""), msg`Could not open Stripe. Try again.`)).toBe(
    "Could not open Stripe. Try again.",
  );
  expect(
    textOf(
      trpcError("Internal Server Error", {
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
