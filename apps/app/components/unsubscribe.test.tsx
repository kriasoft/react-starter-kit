/** @file The page behind the unsubscribe link in invitation emails. */

import { onlineManager } from "@tanstack/react-query";
import { act, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it } from "vitest";

import {
  failure,
  goOffline,
  goOnline,
  renderApp,
  requestsTo,
  returnToTab,
  server,
  settle,
} from "#components/test-app";
import { emailSuppressionQueryOptions } from "#lib/queries/email-suppression";

let isSuppressed = false;

beforeEach(() => {
  isSuppressed = false;
  server.user = null;
  server.override = (path) => {
    if (path.endsWith("emailSuppression.set")) {
      isSuppressed = requestsTo("emailSuppression.set").at(-1)[0].isSuppressed;
    } else if (!path.endsWith("emailSuppression.get")) return undefined;
    const data = {
      email: "jane@example.com",
      category: "invitation",
      isSuppressed,
    };
    return Response.json([{ result: { data } }]);
  };
});

const heading = (name: string) => screen.findByRole("heading", { name });
const button = (name: string) => screen.getByRole("button", { name });
function refuseToken() {
  const data = { code: "BAD_REQUEST", httpStatus: 400 };
  return Response.json([{ error: { code: -32600, message: "No", data } }], {
    status: 400,
  });
}
const statusRequests = () => requestsTo("emailSuppression.get");
const changes = () => requestsTo("emailSuppression.set");

it("asks a signed-out visitor first, and can be undone", async () => {
  const { user } = await renderApp("/unsubscribe?token=abc");

  expect(await heading("Stop all invitation emails?")).toBeVisible();
  expect(screen.getByText("Email preferences")).toBeVisible();
  expect(document.title).toContain("Email preferences");
  expect(screen.getByText("jane@example.com")).toBeVisible();
  expect(screen.getByText(/from every organization/)).toBeVisible();
  expect(screen.getByText(/does not decline any invitation/)).toBeVisible();
  expect(screen.getByText(/still get sign-in codes/)).toBeVisible();
  expect(changes()).toEqual([]);

  await user.click(button("Unsubscribe"));
  expect(await heading("Invitation emails are off")).toHaveFocus();
  expect(screen.getByText("jane@example.com")).toBeVisible();
  expect(
    screen.getByText(/link you used also turns the emails back on/),
  ).toBeVisible();
  expect(changes()).toEqual([{ 0: { token: "abc", isSuppressed: true } }]);

  await user.click(button("Undo"));
  expect(await heading("Invitation emails are on")).toHaveFocus();
  expect(screen.queryByText(/does not decline/)).toBeNull();
  expect(changes()).toHaveLength(2);

  // A failed change leaves the heading as it is
  server.override = () => failure(500);
  await user.click(button("Unsubscribe"));
  expect(await screen.findByRole("alert")).toBeVisible();
  expect(await heading("Invitation emails are on")).toBeVisible();
});

it("offers to turn the emails back on when the link is opened again", async () => {
  isSuppressed = true;
  const { user } = await renderApp("/unsubscribe?token=abc");

  expect(await heading("Invitation emails are off")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  expect(changes()).toEqual([]);

  await user.click(button("Turn invitation emails back on"));
  expect(await heading("Invitation emails are on")).toHaveFocus();
  expect(changes()).toEqual([{ 0: { token: "abc", isSuppressed: false } }]);
});

/** The choice changes in another tab, and the visitor returns to this one. */
function changeElsewhere(value: boolean) {
  isSuppressed = value;
  returnToTab();
}

it("takes the focus off an action that another tab has reversed", async () => {
  const { user } = await renderApp("/unsubscribe?token=abc");
  await heading("Stop all invitation emails?");
  await user.click(button("Unsubscribe"));
  await heading("Invitation emails are off");
  button("Undo").focus();

  changeElsewhere(false);
  // Not "are on", which confirms a change made here
  expect(await heading("Stop all invitation emails?")).toHaveFocus();
  expect(screen.getByRole("status")).toHaveTextContent(
    "Invitation emails are now on.",
  );
  await user.keyboard("{Enter}");
  await user.keyboard(" ");
  await settle();
  expect(changes()).toHaveLength(1);

  // A deliberate press still works
  await user.tab();
  expect(button("Unsubscribe")).toHaveFocus();
  await user.keyboard("{Enter}");
  expect(await heading("Invitation emails are off")).toHaveFocus();
  expect(changes()).toHaveLength(2);
  expect(screen.getByRole("status")).toBeEmptyDOMElement();
});

it("also takes the focus off an action that follows an Undo", async () => {
  isSuppressed = true;
  const { user } = await renderApp("/unsubscribe?token=abc");
  await heading("Invitation emails are off");
  await user.click(button("Turn invitation emails back on"));
  await heading("Invitation emails are on");
  button("Unsubscribe").focus();

  changeElsewhere(true);
  expect(await heading("Invitation emails are off")).toHaveFocus();
  await user.keyboard("{Enter}");
  await settle();
  expect(changes()).toHaveLength(1);
});

it("ignores a press that began on an action another tab has reversed", async () => {
  const { user } = await renderApp("/unsubscribe?token=abc");
  await heading("Stop all invitation emails?");
  await user.click(button("Unsubscribe"));
  await heading("Invitation emails are off");

  await user.pointer({ keys: "[MouseLeft>]", target: button("Undo") });
  changeElsewhere(false);
  await heading("Stop all invitation emails?");
  await user.pointer({ keys: "[/MouseLeft]", target: button("Unsubscribe") });
  await settle();
  expect(changes()).toHaveLength(1);
});

it("does not offer Undo again when other tabs reverse the choice twice", async () => {
  const { user } = await renderApp("/unsubscribe?token=abc");
  await heading("Stop all invitation emails?");
  await user.click(button("Unsubscribe"));
  await heading("Invitation emails are off");

  changeElsewhere(false);
  await heading("Stop all invitation emails?");
  changeElsewhere(true);
  await heading("Invitation emails are off");
  expect(button("Turn invitation emails back on")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  expect(screen.getByRole("status")).toHaveTextContent(
    "Invitation emails are now off.",
  );
});

it("drops an error once another tab changes the choice", async () => {
  const answer = server.override;
  const { user } = await renderApp("/unsubscribe?token=abc");
  await heading("Stop all invitation emails?");
  server.override = (path) =>
    path.endsWith("emailSuppression.set") ? failure(500) : answer?.(path);
  await user.click(button("Unsubscribe"));
  await screen.findByRole("alert");

  changeElsewhere(true);
  await heading("Invitation emails are off");
  expect(button("Turn invitation emails back on")).toBeVisible(); // Not "Undo"
  changeElsewhere(false);
  await heading("Stop all invitation emails?");
  expect(screen.queryByRole("alert")).toBeNull();
});

it("leaves other focus alone when another tab changes the choice", async () => {
  await renderApp("/unsubscribe?token=abc");
  await heading("Stop all invitation emails?");
  const home = screen.getByRole("link");
  home.focus();

  changeElsewhere(true);
  await heading("Invitation emails are off");
  expect(home).toHaveFocus();
});

it("keeps the action and its focus when a refetch changes nothing", async () => {
  const { user } = await renderApp("/unsubscribe?token=abc");
  await heading("Stop all invitation emails?");
  await user.click(button("Unsubscribe"));
  await heading("Invitation emails are off");
  button("Undo").focus();

  const requests = statusRequests().length;
  returnToTab();
  await waitFor(() =>
    expect(statusRequests().length).toBeGreaterThan(requests),
  );
  await settle();
  expect(button("Undo")).toHaveFocus();
  expect(screen.getByRole("status")).toBeEmptyDOMElement();
});

it("ignores an older status that arrives after a save", async () => {
  const answer = server.override;
  const { user } = await renderApp("/unsubscribe?token=abc");
  await heading("Stop all invitation emails?");
  const gate = Promise.withResolvers<undefined>();
  const requests = statusRequests().length;
  server.override = async (path) => {
    const response = answer?.(path);
    if (path.endsWith("emailSuppression.get")) await gate.promise;
    return response;
  };
  returnToTab();
  await waitFor(() =>
    expect(statusRequests().length).toBeGreaterThan(requests),
  );
  await user.click(button("Unsubscribe"));
  await heading("Invitation emails are off");

  gate.resolve(undefined);
  await settle();
  expect(button("Undo")).toBeVisible();
});

it("checks before it reports a save whose response was lost", async () => {
  const answer = server.override;
  const { user } = await renderApp("/unsubscribe?token=abc");
  await heading("Stop all invitation emails?");
  const gate = Promise.withResolvers<undefined>();
  const requests = statusRequests().length;
  server.override = async (path) => {
    const response = answer?.(path);
    if (path.endsWith("emailSuppression.set")) return failure(500);
    await gate.promise;
    return response;
  };

  await user.click(button("Unsubscribe"));
  await waitFor(() =>
    expect(statusRequests().length).toBeGreaterThan(requests),
  );
  await settle();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(button("Saving...")).toHaveFocus();
  expect(button("Saving...")).toHaveAttribute("aria-disabled", "true");
  await user.keyboard("{Enter}");
  expect(changes()).toHaveLength(1);

  gate.resolve(undefined);
  expect(await heading("Invitation emails are off")).toHaveFocus();
  expect(button("Undo")).toBeVisible();
  expect(screen.queryByRole("alert")).toBeNull();
});

it("says that it does not know when the check fails too", async () => {
  const answer = server.override;
  const { user } = await renderApp("/unsubscribe?token=abc");
  await heading("Stop all invitation emails?");
  // The choice is saved, but nothing gets back
  server.override = (path) => {
    void answer?.(path);
    return failure(500);
  };

  await user.click(button("Unsubscribe"));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "We could not confirm your choice. Try again.",
  );
  expect(button("Unsubscribe")).toHaveFocus();

  // As when the connection returns
  server.override = answer;
  returnToTab();
  expect(await heading("Invitation emails are off")).toHaveFocus();
  expect(screen.queryByRole("alert")).toBeNull();
});

it("keeps the notice and the focus during a retry", async () => {
  const answer = server.override;
  server.override = () => failure(500);
  const { user } = await renderApp("/unsubscribe?token=abc");
  const retry = await screen.findByRole("button", { name: "Try again" });

  const gate = Promise.withResolvers<undefined>();
  server.override = async (path) => {
    await gate.promise;
    return answer?.(path);
  };
  await user.click(retry);
  expect(await screen.findByRole("button", { name: "Loading..." })).toBe(retry);
  expect(retry).toHaveFocus();

  gate.resolve(undefined);
  expect(await heading("Stop all invitation emails?")).toHaveFocus();
});

it("leaves other focus alone when the choice loads after a failure", async () => {
  const { override } = server;
  server.override = () => failure(500);
  await renderApp("/unsubscribe?token=abc");
  await heading("Could not load your choice");
  const home = screen.getByRole("link");
  home.focus();

  server.override = override;
  returnToTab();
  await heading("Stop all invitation emails?");
  expect(home).toHaveFocus();
});

it("does not claim success when the change fails", async () => {
  const { user } = await renderApp("/unsubscribe?token=abc");
  await heading("Stop all invitation emails?");
  const answer = server.override;
  server.override = (path) =>
    path.endsWith("emailSuppression.set") ? failure(500) : answer?.(path);

  await user.click(button("Unsubscribe"));

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Could not save your choice",
  );
  expect(await heading("Stop all invitation emails?")).toBeVisible();
});

it("says where to find the link when opened without one", async () => {
  await renderApp("/unsubscribe");
  expect(await heading("Use the link in an invitation email")).toBeVisible();
  expect(screen.queryByText(/doesn’t work/)).toBeNull();
  expect(screen.queryByRole("button")).toBeNull();
  expect(statusRequests()).toEqual([]);
});

it.each(["?token=", "?token=12", "?token=%5B%5D"])(
  "calls a malformed link broken: %s",
  async (search) => {
    await renderApp(`/unsubscribe${search}`);
    expect(await heading("This link doesn’t work")).toBeVisible();
    expect(statusRequests()).toEqual([]);
  },
);

it("moves the focus when a retry finds that the token is refused", async () => {
  server.override = () => failure(500);
  const { user } = await renderApp("/unsubscribe?token=abc");
  const retry = await screen.findByRole("button", { name: "Try again" });

  server.override = refuseToken;
  await user.click(retry);
  expect(await heading("This link doesn’t work")).toHaveFocus();
});

it("explains a refused token, also when the visitor returns to the tab", async () => {
  server.override = refuseToken;
  await renderApp("/unsubscribe?token=abc");
  const title = await heading("This link doesn’t work");
  expect(statusRequests()).toHaveLength(1);

  server.override = () => new Promise(() => {}); // Never answers
  returnToTab();
  await settle();
  expect(title).toBeVisible();
});

it("says so when a retry fails offline, and recovers once online", async () => {
  const answer = server.override;
  server.override = () => failure(500);
  const { user } = await renderApp("/unsubscribe?token=abc");
  const retry = await screen.findByRole("button", { name: "Try again" });

  goOffline();
  const requests = statusRequests().length;
  await user.click(retry);
  await waitFor(() =>
    expect(statusRequests().length).toBeGreaterThan(requests),
  );
  expect(await screen.findByRole("button", { name: "Try again" })).toBe(retry);

  goOnline();
  server.override = answer;
  expect(await heading("Stop all invitation emails?")).toBeVisible();
});

it("leaves the focus alone when a refetch in the background fails", async () => {
  const { queryClient } = await renderApp("/unsubscribe?token=abc");
  await heading("Stop all invitation emails?");
  const unsubscribe = button("Unsubscribe");
  unsubscribe.focus();

  goOffline();
  act(() => onlineManager.setOnline(true)); // Back online, but the API is not
  const { queryKey } = emailSuppressionQueryOptions("abc");
  await waitFor(() =>
    expect(queryClient.getQueryState(queryKey)?.status).toBe("error"),
  );
  await settle();
  expect(unsubscribe).toHaveFocus();
});
