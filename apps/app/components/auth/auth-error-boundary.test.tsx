/** @file The ways out that the error screens offer. */

import { I18nProvider } from "@lingui/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";

import { i18n } from "#lib/i18n";

import { AppErrorBoundary, AuthErrorBoundary } from "./auth-error-boundary";

beforeEach(() => {
  // React and the boundary log what they catch
  vi.spyOn(console, "error").mockImplementation(() => {});
});

/** Opens a page that throws `error`. The page before it, "Home", waits for `loader`. */
async function renderError(
  error: Error,
  Boundary = AppErrorBoundary,
  loader?: () => Promise<void>,
) {
  const rootRoute = createRootRoute({
    component: () => (
      <Boundary>
        <Outlet />
      </Boundary>
    ),
  });
  const routes = [
    createRoute({
      getParentRoute: () => rootRoute,
      path: "/",
      loader,
      component: () => <h1>Home</h1>,
    }),
    createRoute({
      getParentRoute: () => rootRoute,
      path: "/broken",
      component: () => {
        throw error;
      },
    }),
  ];
  const router = createRouter({
    routeTree: rootRoute.addChildren(routes),
    history: createMemoryHistory({ initialEntries: ["/", "/broken"] }),
  });
  render(
    <I18nProvider i18n={i18n}>
      <QueryClientProvider client={new QueryClient()}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </I18nProvider>,
  );
  await screen.findByRole("heading", { name: "Something went wrong" });
  return router;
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
  await renderError(new Error(message));

  expect(document.body).not.toHaveTextContent(message);
  expect(reload).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "Reload page" }));
  expect(reload).toHaveBeenCalledOnce();
});

it("offers to try again after a failed request", async () => {
  await renderError(new TypeError("Failed to fetch"));
  expect(screen.getByRole("button", { name: "Try again" })).toBeVisible();
});

it.each([
  ["AppErrorBoundary", AppErrorBoundary],
  ["AuthErrorBoundary", AuthErrorBoundary],
])(
  "%s shows the previous page after Back, once it has loaded",
  async (_name, Boundary) => {
    const gate = Promise.withResolvers<void>();
    const router = await renderError(
      new Error("Broken"),
      Boundary,
      () => gate.promise,
    );

    await act(async () => router.history.back());
    expect(router.state.location.pathname).toBe("/");
    expect(screen.queryByRole("heading", { name: "Home" })).toBeNull();

    gate.resolve();
    expect(await screen.findByRole("heading", { name: "Home" })).toBeVisible();
  },
);
