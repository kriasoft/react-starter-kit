import { expect, it } from "vitest";

import { getSafeRedirectUrl, isValidRedirectUrl } from "./auth-config";

it.each(["/", "/settings", "/settings?tab=profile#account", "/a%20b"])(
  "allows %j",
  (url) => {
    expect(isValidRedirectUrl(url)).toBe(true);
  },
);

it.each([
  "/\\example.invalid",
  "/\t/example.invalid",
  "/\n/example.invalid",
  "/\r/example.invalid",
  "//example.invalid",
  "https://example.invalid",
  "example.invalid",
  "/path\0",
])("refuses %j", (url) => {
  expect(isValidRedirectUrl(url)).toBe(false);
});

it("falls back to / for an invalid redirect", () => {
  expect(getSafeRedirectUrl("/\\example.invalid")).toBe("/");
});
