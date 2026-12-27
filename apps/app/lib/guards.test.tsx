import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { failure, findSwitcher, renderApp, server } from "#components/test-app";

describe.each(["/login", "/signup"])("the guard of %s", (path) => {
  it.each([
    ["the page to return to", "?returnTo=%2Facme%2Fsettings%2Fmembers"],
    // `/` leads on to the organization
    ["the app without one", ""],
  ])("sends a signed-in user to %s", async (_, search) => {
    const { router } = await renderApp(path + search);
    await findSwitcher("Acme Inc");
    expect(router.state.location.href).toBe(
      search ? "/acme/settings/members" : "/acme",
    );
  });

  it("shows the form when the session check fails", async () => {
    server.override = (requested) =>
      requested === "/get-session" ? failure(503) : undefined;
    const { router } = await renderApp(path);
    expect(router.state.location.pathname).toBe(path);
    expect(
      screen.getByRole("button", { name: "Continue with email" }),
    ).toBeVisible();
  });
});
