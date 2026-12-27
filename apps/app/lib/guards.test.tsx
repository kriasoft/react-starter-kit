import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { failure, findSwitcher, renderApp, server } from "#components/test-app";

describe.each(["/login", "/signup"])("the guard of %s", (path) => {
  it.each([
    [
      "`returnTo`",
      "?returnTo=%2Facme%2Fsettings%2Fmembers",
      "/acme/settings/members",
    ],
    // Which leads on to the organization
    ["`/` without one", "", "/acme"],
  ])("sends a signed-in user to %s", async (_, search, destination) => {
    const { router } = await renderApp(path + search);
    await findSwitcher("Acme Inc");
    expect(router.state.location.href).toBe(destination);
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
