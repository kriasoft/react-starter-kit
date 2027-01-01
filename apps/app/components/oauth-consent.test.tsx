/** @file The page where a user connects an app, and the list to disconnect it. */

import { act, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import {
  acme,
  expectAnnouncement,
  failure,
  northwind,
  fetchMock,
  hold,
  type Organization,
  renderApp,
  requestsTo,
  returnToTab,
  server,
} from "#components/test-app";

// Values that the router would rewrite if they were parameters of the page
const request = new URLSearchParams([
  ["client_id", "client_1"],
  ["redirect_uri", "http://127.0.0.1:8090/callback"],
  ["scope", "invitations:read offline_access"],
  ["state", "12345678901234567890"],
  ["ba_param", "client_id"],
  ["ba_param", "state"],
  ["sig", "a+b/c="],
]).toString();
const page = `/oauth/consent?request=${encodeURIComponent(request)}`;

afterEach(() => vi.restoreAllMocks());

const spyOnLeaving = () =>
  vi.spyOn(window.location, "assign").mockImplementation(() => {});

const consentHeaders = () =>
  fetchMock.mock.calls
    .filter(([input]) => String(input).includes("/oauth2/consent"))
    .map(([, init]) => new Headers(init?.headers).get("X-Organization-Id"));

it("connects the workspace that the user picks, and no other", async () => {
  const assign = spyOnLeaving();
  const { user } = await renderApp(page);
  await screen.findByRole("heading", {
    name: `Connect Helper to ${import.meta.env.VITE_APP_NAME}`,
  });
  expect(screen.getByText("127.0.0.1:8090")).toBeVisible();

  // Nothing is picked for a user of several
  await user.click(screen.getByRole("button", { name: "Connect" }));
  expect(requestsTo("/oauth2/consent")).toEqual([]);
  expect(screen.getByRole("alert")).toHaveTextContent("Choose a workspace");
  expect(screen.getByRole("radiogroup")).toBeInvalid();
  expect(screen.getAllByRole("radio")[0]).toHaveFocus();
  expect(screen.queryByRole("radio", { checked: true })).toBeNull();

  await user.click(screen.getByRole("radio", { name: northwind.name }));
  expect(screen.queryByRole("alert")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Connect" }));
  await waitFor(() => expect(assign).toHaveBeenCalledOnce());
  expect(assign).toHaveBeenCalledWith(server.consentAnswer);
  expect(requestsTo("/oauth2/consent")).toEqual([
    { accept: true, oauth_query: request },
  ]);
  expect(consentHeaders()).toEqual([northwind.id]);
});

it("keeps the choice while connecting, and can connect again after Back", async () => {
  const assign = spyOnLeaving();
  const release = hold("/oauth2/consent");
  const { user } = await renderApp(page);
  await user.click(await screen.findByRole("radio", { name: northwind.name }));
  await user.click(screen.getByRole("button", { name: "Connect" }));
  await screen.findByRole("button", { name: "Connecting..." });
  await user.click(screen.getByRole("radio", { name: acme.name }));
  expect(screen.getByRole("radio", { name: northwind.name })).toBeChecked();
  release();
  await waitFor(() => expect(assign).toHaveBeenCalledOnce());

  // Back restores the page as it was
  const event = new Event("pageshow");
  Object.assign(event, { persisted: true });
  act(() => void window.dispatchEvent(event));
  await user.click(await screen.findByRole("button", { name: "Connect" }));
  await waitFor(() => expect(assign).toHaveBeenCalledTimes(2));
  expect(consentHeaders()).toEqual([northwind.id, northwind.id]);
});

it("does not connect another workspace once the picked one is gone", async () => {
  const { user } = await renderApp(page);
  await user.click(await screen.findByRole("radio", { name: acme.name }));
  server.organizations = [northwind];
  returnToTab();
  await waitFor(() =>
    expect(screen.queryByRole("radio", { name: acme.name })).toBeNull(),
  );
  expect(screen.getByRole("radio", { name: northwind.name })).not.toBeChecked();
  await user.click(screen.getByRole("button", { name: "Connect" }));
  expect(screen.getByRole("alert")).toHaveTextContent("Choose a workspace");
  expect(requestsTo("/oauth2/consent")).toEqual([]);
});

it("does not retry with another workspace once the only one is gone", async () => {
  server.organizations = [acme];
  server.override = (path) => {
    if (path !== "/oauth2/consent") return undefined;
    server.organizations = [northwind];
    return failure(403, "YOU_ARE_NOT_A_MEMBER_OF_THIS_ORGANIZATION");
  };
  const { user } = await renderApp(page);
  await user.click(await screen.findByRole("button", { name: "Connect" }));
  const radio = await screen.findByRole("radio", { name: northwind.name });
  expect(radio).not.toBeChecked();
  expect(screen.getByRole("alert")).toHaveTextContent(
    "You are not a member of this workspace.",
  );
  await user.click(screen.getByRole("button", { name: "Connect" }));
  expect(consentHeaders()).toEqual([acme.id]);
});

it("keeps the request unchanged through the login page", async () => {
  server.user = null;
  const { router } = await renderApp(page);
  expect(router.state.location.pathname).toBe("/login");
  expect(router.state.location.search).toEqual({ returnTo: page });
  await screen.findByText("Next, you can connect the app.");
});

it("cancels without a workspace", async () => {
  const assign = spyOnLeaving();
  const { user } = await renderApp(page);
  await user.click(await screen.findByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(assign).toHaveBeenCalledOnce());
  expect(requestsTo("/oauth2/consent")).toEqual([
    { accept: false, oauth_query: request },
  ]);
  expect(consentHeaders()).toEqual([null]);
});

it("lets a user without a workspace go back to the app", async () => {
  const assign = spyOnLeaving();
  server.organizations = [];
  const { user } = await renderApp(page);
  await screen.findByRole("heading", {
    name: "You need a workspace first",
  });
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(assign).toHaveBeenCalledOnce());
  expect(requestsTo("/oauth2/consent")).toEqual([
    { accept: false, oauth_query: request },
  ]);
});

it("comes back after signing out to use another account", async () => {
  const setHref = vi
    .spyOn(window.location, "href", "set")
    .mockImplementation(() => {});
  const { user } = await renderApp(page);
  await user.click(await screen.findByRole("button", { name: "Sign out" }));
  await waitFor(() =>
    expect(setHref).toHaveBeenCalledWith(
      `/login?returnTo=${encodeURIComponent(page)}`,
    ),
  );
});

it("signs out for an app that wants a new login", async () => {
  const setHref = vi
    .spyOn(window.location, "href", "set")
    .mockImplementation(() => {});
  server.organizations = [acme];
  const signedAnew = request.replace("sig=", "sig=new");
  server.consentAnswer = `/api/oauth/consent?${signedAnew}`;
  const { user } = await renderApp(page);
  await user.click(await screen.findByRole("button", { name: "Connect" }));
  await waitFor(() =>
    expect(setHref).toHaveBeenCalledWith(
      `/login?returnTo=${encodeURIComponent(`/oauth/consent?request=${encodeURIComponent(signedAnew)}`)}`,
    ),
  );
  expect(server.user).toBeNull();
});

it("goes back to an app on our own origin", async () => {
  const assign = spyOnLeaving();
  server.consentAnswer = `${window.location.origin}/callback?code=1`;
  const { user } = await renderApp(page);
  await user.click(await screen.findByRole("button", { name: "Cancel" }));
  await waitFor(() =>
    expect(assign).toHaveBeenCalledWith(server.consentAnswer),
  );
  expect(server.user).not.toBeNull();
});

it("does not open an address that would run as a script", async () => {
  const assign = spyOnLeaving();
  server.consentAnswer = "javascript://localhost/%0aalert(1)";
  const { user } = await renderApp(page);
  await user.click(await screen.findByRole("button", { name: "Cancel" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("not safe");
  expect(assign).not.toHaveBeenCalled();
});

it("explains a request that has expired", async () => {
  server.organizations = [acme];
  server.override = (path) =>
    path === "/oauth2/consent" ? failure(400) : undefined;
  const { user } = await renderApp(page);
  await screen.findByRole("heading", {
    name: `Connect Helper to ${import.meta.env.VITE_APP_NAME}`,
  });
  // Nothing to choose with one organization
  expect(screen.getByText(acme.name)).toBeVisible();
  expect(screen.queryByRole("radio")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Connect" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "This request is no longer valid.",
  );
});

it.each([
  "",
  "?request=redirect_uri%3Dhttps%253A%252F%252Fexample.com%26sig%3D1",
])("refuses an incomplete link (%s)", async (search) => {
  await renderApp(`/oauth/consent${search}`);
  await screen.findByRole("heading", { name: "This link is not valid" });
});

const connectionTo = ({ id, name, slug }: Organization) => ({
  id: `oaconsent_${slug}`,
  clientName: "Helper",
  organizationId: id,
  organizationName: name,
  organizationSlug: slug,
  connectedAt: "2026-01-05T12:00:00.000Z",
});

it("tells the workspace apart from one of the same name", async () => {
  server.organizations = [acme, { ...northwind, name: acme.name }];
  server.connections = [connectionTo(acme)];
  await renderApp("/settings/account");
  await screen.findByRole("button", {
    name: `Disconnect Helper from ${acme.name} (${acme.slug})`,
  });
});

it("tells two connected workspaces apart without the list of all", async () => {
  // Renamed since the page loaded its list
  server.connections = [
    connectionTo(acme),
    { ...connectionTo(northwind), organizationName: acme.name },
  ];
  await renderApp("/settings/account");
  for (const { slug } of [acme, northwind]) {
    await screen.findByRole("button", {
      name: `Disconnect Helper from ${acme.name} (${slug})`,
    });
  }
});

it("says when connections fail to load, and keeps those it has", async () => {
  const fail = (path: string) =>
    path === "/api/trpc/mcp.listConnections" ? failure(500) : undefined;
  server.connections = [connectionTo(acme)];
  server.override = fail;
  await renderApp("/settings/account");
  await screen.findByText("Could not load connected apps.");

  server.override = undefined;
  returnToTab();
  const name = `Disconnect Helper from ${acme.name}`;
  await screen.findByRole("button", { name });
  expect(screen.queryByText("Could not load connected apps.")).toBeNull();

  server.override = fail;
  returnToTab();
  await screen.findByText("Could not load connected apps.");
  expect(screen.getByRole("button", { name })).toBeVisible();
});

const disconnectButton = ({ name }: Organization) => ({
  name: `Disconnect Helper from ${name}`,
});

it("disconnects an app from one workspace at a time", async () => {
  server.connections = [acme, northwind].map(connectionTo);
  const { user } = await renderApp("/settings/account");
  const button = await screen.findByRole("button", disconnectButton(acme));
  const release = hold("/api/trpc/mcp.disconnect");
  await user.click(button);
  // Only the row that is going says so
  await waitFor(() =>
    expect(button).toHaveAccessibleName(
      `${disconnectButton(acme).name} (disconnecting)`,
    ),
  );
  expect(
    screen.getByRole("button", disconnectButton(northwind)),
  ).toHaveAttribute("aria-disabled", "true");
  release();

  await expectAnnouncement(`Disconnected Helper from ${acme.name}`);
  const heading = screen.getByRole("heading", { name: "Connected apps" });
  expect(heading).toHaveFocus();
  expect(server.connections).toEqual([connectionTo(northwind)]);
  expect(screen.queryByRole("button", disconnectButton(acme))).toBeNull();

  // The last one leaves the card, with the focus and the message
  await user.click(screen.getByRole("button", disconnectButton(northwind)));
  await expectAnnouncement(`Disconnected Helper from ${northwind.name}`);
  expect(heading).toBeVisible();
  expect(heading).toHaveFocus();
  expect(server.connections).toEqual([]);
});

it("drops the message once the app is connected again", async () => {
  server.connections = [connectionTo(acme)];
  const { user } = await renderApp("/settings/account");
  await user.click(await screen.findByRole("button", disconnectButton(acme)));
  const message = `Disconnected Helper from ${acme.name}`;
  await expectAnnouncement(message);

  server.connections = [{ ...connectionTo(acme), id: "oaconsent_new" }];
  returnToTab();
  await screen.findByRole("button", disconnectButton(acme));
  expect(screen.queryByText(message)).toBeNull();
});

it("keeps the row and the focus when disconnecting fails", async () => {
  server.connections = [connectionTo(acme)];
  server.override = (path) =>
    path === "/api/trpc/mcp.disconnect" ? failure(500) : undefined;
  const { user } = await renderApp("/settings/account");
  const button = await screen.findByRole("button", disconnectButton(acme));
  await user.click(button);
  await screen.findByRole("alert");
  expect(button).toBeVisible();
  expect(button).toHaveFocus();

  server.override = undefined;
  await user.click(button);
  await expectAnnouncement(`Disconnected Helper from ${acme.name}`);
  expect(screen.queryByRole("alert")).toBeNull();
});
