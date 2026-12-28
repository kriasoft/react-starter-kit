/** @file Which way out the generic error screen offers. */

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";

import { AppErrorBoundary } from "./auth-error-boundary";

beforeEach(() => {
  // React and the boundary log what they catch
  vi.spyOn(console, "error").mockImplementation(() => {});
});

function renderError(error: Error) {
  const Page = () => {
    throw error;
  };
  render(
    <AppErrorBoundary>
      <Page />
    </AppErrorBoundary>,
  );
}

it.each([
  "Failed to fetch dynamically imported module: https://example.com/_app/assets/login-1.js",
  "error loading dynamically imported module: https://example.com/_app/assets/login-1.js",
  "Importing a module script failed.",
  "Unable to preload CSS for https://example.com/_app/assets/login-1.css",
])("reloads the page after “%s”", async (message) => {
  const reload = vi
    .spyOn(window.location, "reload")
    .mockImplementation(() => {});
  renderError(new Error(message));

  expect(document.body).not.toHaveTextContent(message);
  expect(reload).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "Reload Page" }));
  expect(reload).toHaveBeenCalledOnce();
});

it("offers to try again after a failed request", () => {
  renderError(new TypeError("Failed to fetch"));
  expect(screen.getByRole("button", { name: "Try Again" })).toBeVisible();
});
