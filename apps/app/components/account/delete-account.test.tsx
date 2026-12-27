/** @file Deleting the account, from Settings and from onboarding. */

import { screen, waitFor, within } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";
import { beforeEach, expect, it, type MockInstance, vi } from "vitest";

import {
  acme,
  alex,
  failure,
  hold,
  northwind,
  type Organization,
  renderApp,
  requestsTo,
  rosterOf,
  server,
  userIdHeadersTo,
} from "#components/test-app";

const solo: Organization = {
  id: "org_s1o2l3o4",
  name: "Solo Studio",
  slug: "solo",
  role: "owner",
};

function belongTo(...organizations: Organization[]) {
  server.organizations = organizations;
  server.members = Object.fromEntries(
    organizations.map((org) => [org.id, rosterOf(org)]),
  );
}

let leave: MockInstance;
beforeEach(() => {
  belongTo(solo, northwind);
  leave = vi.spyOn(window.location, "href", "set").mockImplementation(() => {});
  return () => leave.mockRestore();
});

async function openDialog(user: UserEvent) {
  await user.click(
    await screen.findByRole("button", { name: "Delete account" }),
  );
  return within(await screen.findByRole("dialog"));
}

async function confirm(
  user: UserEvent,
  dialog: Awaited<ReturnType<typeof openDialog>>,
) {
  await user.type(await dialog.findByRole("textbox"), alex.email);
  await user.click(dialog.getByRole("button", { name: "Delete account" }));
}

it("names what goes too, and deletes only after the address is typed", async () => {
  const { user } = await renderApp("/settings/account");
  const dialog = await openDialog(user);
  const input = await dialog.findByRole("textbox");
  await waitFor(() => expect(input).toHaveFocus());
  expect(dialog.getByRole("list")).toHaveTextContent(/^Solo Studio$/);
  const button = dialog.getByRole("button", { name: "Delete account" });

  await user.type(input, "alex{Enter}");
  expect(button).toBeDisabled();
  expect(requestsTo("/delete-user")).toEqual([]);

  await user.clear(input);
  await user.type(input, `${alex.email}{Enter}`);
  await waitFor(() => expect(leave).toHaveBeenCalledWith("/login"));
  expect(userIdHeadersTo("/delete-user")).toEqual([alex.id]);
  expect(server.user).toBeNull();
});

it("links to where a sole owner can solve it, and offers no deletion", async () => {
  belongTo(acme, solo);
  const { user, router } = await renderApp("/settings/account");
  const dialog = await openDialog(user);
  expect(await dialog.findByRole("alert")).toHaveTextContent("only owner");
  expect(screen.getByRole("dialog")).toHaveFocus(); // Not "Close"
  expect(dialog.queryByRole("textbox")).toBeNull();
  expect(dialog.queryByText("Solo Studio")).toBeNull();
  expect(
    dialog.getByRole("link", { name: "Delete organization Acme Inc" }),
  ).toHaveAttribute("href", "/acme/settings/general");
  await user.click(
    dialog.getByRole("link", { name: "Choose another owner of Acme Inc" }),
  );
  await waitFor(() =>
    expect(router.state.location.pathname).toBe("/acme/settings/members"),
  );
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

it("shows what changed since the dialog was opened", async () => {
  const { user } = await renderApp("/settings/account");
  const dialog = await openDialog(user);
  await dialog.findByText("Solo Studio");
  // Everybody else leaves Northwind
  server.members[northwind.id] = server.members[northwind.id].slice(0, 1);
  await confirm(user, dialog);
  expect(await dialog.findByText("Northwind Labs")).toBeVisible();
  expect(dialog.getByRole("alert")).toHaveTextContent("Check the list");
  expect(server.user).not.toBeNull();

  // The longer list needs a new confirmation
  expect(dialog.getByRole("textbox")).toHaveValue("");
  await confirm(user, dialog);
  // Northwind has a plan
  expect(await dialog.findByText(/Stripe still has/)).toHaveTextContent(
    "Northwind Labs",
  );
  expect(dialog.getByRole("link", { name: "Billing" })).toHaveAttribute(
    "href",
    "/northwind/settings/billing",
  );
});

it("tells apart organizations with the same name", async () => {
  belongTo(solo, { ...northwind, name: solo.name });
  const { user } = await renderApp("/settings/account");
  const dialog = await openDialog(user);
  await dialog.findByText(`Solo Studio (${solo.slug})`);
});

it("asks to log in again when the sign-in is too old", async () => {
  const { user } = await renderApp("/settings/account");
  const dialog = await openDialog(user);
  server.override = (path) =>
    path === "/delete-user" ? failure(400, "SESSION_EXPIRED") : undefined;
  await confirm(user, dialog);
  expect(await dialog.findByRole("alert")).toHaveTextContent(
    "more than a day ago",
  );
  await user.click(dialog.getByRole("button", { name: "Log in again" }));
  await waitFor(() =>
    expect(leave).toHaveBeenCalledWith(
      `/login?returnTo=${encodeURIComponent("/settings/account")}`,
    ),
  );
});

it("cannot be closed or sent twice while it runs", async () => {
  const { user } = await renderApp("/settings/account");
  const dialog = await openDialog(user);
  const release = hold("/delete-user");
  await confirm(user, dialog);
  await user.keyboard("{Enter}{Escape}");
  expect(
    await dialog.findByRole("button", { name: "Deleting..." }),
  ).toBeDisabled();
  expect(requestsTo("/delete-user")).toHaveLength(1);
  release();
  await waitFor(() => expect(leave).toHaveBeenCalledWith("/login"));
});

it("goes to the login page when only the answer was lost", async () => {
  const { user, router } = await renderApp("/settings/account");
  const dialog = await openDialog(user);
  server.override = (path) => {
    if (path !== "/delete-user") return undefined;
    server.user = null;
    throw new TypeError("Failed to fetch");
  };
  await confirm(user, dialog);
  await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
});

it("retries when the organizations do not load", async () => {
  const { user } = await renderApp("/settings/account");
  server.override = (path) =>
    path === "/api/trpc/account.deletionPreview" ? failure(503) : undefined;
  const dialog = await openDialog(user);
  expect(await dialog.findByRole("alert")).toHaveTextContent(
    "Couldn’t check your organizations",
  );
  expect(dialog.queryByRole("textbox")).toBeNull();
  server.override = undefined;
  await user.click(dialog.getByRole("button", { name: "Retry" }));
  await dialog.findByText("Solo Studio");

  // Nor does it go by the list from last time
  await user.keyboard("{Escape}");
  server.override = (path) =>
    path === "/api/trpc/account.deletionPreview" ? failure(503) : undefined;
  const reopened = await openDialog(user);
  await reopened.findByRole("button", { name: "Retry" });
  expect(reopened.queryByRole("textbox")).toBeNull();
});

it("works from onboarding, after the last organization is gone", async () => {
  belongTo();
  const { user } = await renderApp("/onboarding");
  const dialog = await openDialog(user);
  await confirm(user, dialog);
  await waitFor(() => expect(leave).toHaveBeenCalledWith("/login"));
});
