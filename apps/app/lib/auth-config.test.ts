import { expect, it } from "vitest";

import { getSafeRedirectUrl } from "./auth-config";

it.each(["/", "/settings", "/settings?tab=profile#account", "/a%20b"])(
  "allows %j",
  (url) => {
    expect(getSafeRedirectUrl(url)).toBe(url);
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
  "",
  undefined,
])("falls back to / for %j", (url) => {
  expect(getSafeRedirectUrl(url)).toBe("/");
});
