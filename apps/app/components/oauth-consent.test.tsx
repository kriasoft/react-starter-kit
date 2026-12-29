/** @file The page where a user connects an AI assistant, and the list to end it. */

import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import {
  acme,
  failure,
  northwind,
  fetchMock,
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

it("connects the organization that the user picks, and no other", async () => {
  const assign = spyOnLeaving();
  const { user } = await renderApp(page);
  await screen.findByRole("heading", { name: "Connect Helper" });
  expect(screen.getByText("127.0.0.1:8090")).toBeVisible();

  // Nothing is picked for a user of several
  await user.click(screen.getByRole("button", { name: "Connect" }));
  expect(requestsTo("/oauth2/consent")).toEqual([]);
  expect(screen.getByRole("alert")).toHaveTextContent("Choose an organization");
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

it("keeps the request unchanged through the login page", async () => {
  server.user = null;
  const { router } = await renderApp(page);
  expect(router.state.location.pathname).toBe("/login");
  expect(router.state.location.search).toEqual({ returnTo: page });
  await screen.findByText("Next, you can connect the application.");
});

it("cancels without an organization", async () => {
  const assign = spyOnLeaving();
  const { user } = await renderApp(page);
  await user.click(await screen.findByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(assign).toHaveBeenCalledOnce());
  expect(requestsTo("/oauth2/consent")).toEqual([
    { accept: false, oauth_query: request },
  ]);
  expect(consentHeaders()).toEqual([null]);
});

it("lets a user without an organization go back to the application", async () => {
  const assign = spyOnLeaving();
  server.organizations = [];
  const { user } = await renderApp(page);
  await screen.findByRole("heading", {
    name: "You need an organization first",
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

it("signs out for an application that wants a new login", async () => {
  const setHref = vi
    .spyOn(window.location, "href", "set")
    .mockImplementation(() => {});
  server.organizations = [acme];
  server.consentAnswer = `/api/oauth/consent?${request}`;
  const { user } = await renderApp(page);
  await user.click(await screen.findByRole("button", { name: "Connect" }));
  await waitFor(() =>
    expect(setHref).toHaveBeenCalledWith(
      `/login?returnTo=${encodeURIComponent(page)}`,
    ),
  );
  expect(server.user).toBeNull();
});

it("goes back to an application on the app's own origin", async () => {
  const assign = spyOnLeaving();
  server.consentAnswer = `${window.location.origin}/callback?code=1`;
  const { user } = await renderApp(page);
  await user.click(await screen.findByRole("button", { name: "Cancel" }));
  await waitFor(() =>
    expect(assign).toHaveBeenCalledWith(server.consentAnswer),
  );
  expect(server.user).not.toBeNull();
});

it("explains a request that has expired", async () => {
  server.organizations = [acme];
  server.override = (path) =>
    path === "/oauth2/consent" ? failure(400) : undefined;
  const { user } = await renderApp(page);
  await screen.findByRole("heading", { name: "Connect Helper" });
  // Nothing to choose with one organization
  expect(screen.getByText(acme.name)).toBeVisible();
  expect(screen.queryByRole("radio")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Connect" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "This request is no longer valid.",
  );
});

it("refuses a link without a request", async () => {
  await renderApp("/oauth/consent");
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

it("tells the organization apart from one of the same name", async () => {
  server.organizations = [acme, { ...northwind, name: acme.name }];
  server.connections = [connectionTo(acme)];
  await renderApp("/settings/account");
  await screen.findByRole("button", {
    name: `Disconnect Helper from ${acme.name} (${acme.slug})`,
  });
});

it("says when connections fail to load, and keeps those it has", async () => {
  const fail = (path: string) =>
    path === "/api/trpc/mcp.listConnections" ? failure(500) : undefined;
  server.connections = [connectionTo(acme)];
  server.override = fail;
  await renderApp("/settings/account");
  await screen.findByText("Could not load connected assistants.");

  server.override = undefined;
  returnToTab();
  const name = `Disconnect Helper from ${acme.name}`;
  await screen.findByRole("button", { name });
  expect(screen.queryByText("Could not load connected assistants.")).toBeNull();

  server.override = fail;
  returnToTab();
  await screen.findByText("Could not load connected assistants.");
  expect(screen.getByRole("button", { name })).toBeVisible();
});

it("lists connections in the account settings, and ends one", async () => {
  server.connections = [acme, northwind].map(connectionTo);
  const { user } = await renderApp("/settings/account");
  await user.click(
    await screen.findByRole("button", {
      name: `Disconnect Helper from ${acme.name}`,
    }),
  );
  const heading = screen.getByRole("heading", { name: "Connected assistants" });
  await waitFor(() => expect(heading).toHaveFocus());
  expect(server.connections.map(({ id }) => id)).toEqual([
    "oaconsent_northwind",
  ]);
  expect(
    within(screen.getByRole("main")).queryByRole("button", {
      name: `Disconnect Helper from ${acme.name}`,
    }),
  ).toBeNull();
});
