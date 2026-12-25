/**
 * @file What the account cards in Settings send and show. The Better Auth client is
 * mocked, and its errors are plain objects, as the real ones are.
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { beforeEach, expect, it, vi } from "vitest";

import type { User } from "#lib/auth";
import { sessionQueryKey, useSessionQuery } from "#lib/queries/session";

import { PasskeysCard, ProfileCard, SessionsCard } from ".";

const { auth } = vi.hoisted(() => ({
  auth: {
    getSession: vi.fn(),
    updateUser: vi.fn(),
    revokeOtherSessions: vi.fn(),
    passkey: {
      listUserPasskeys: vi.fn(),
      addPasskey: vi.fn(),
      deletePasskey: vi.fn(),
    },
  },
}));

vi.mock("#lib/auth", () => ({ auth }));
vi.mock("#components/auth", () => ({
  SignInAgain: ({ label }: { label: string }) => <button>{label}</button>,
}));

const alex: User = {
  id: "usr_1",
  name: "Alex Kim",
  email: "alex@example.com",
  emailVerified: true,
  isAnonymous: false,
  createdAt: new Date("2026-01-05T12:00:00.000Z"),
  updatedAt: new Date("2026-01-05T12:00:00.000Z"),
};
const fetchOptions = { headers: { "X-User-Id": alex.id } };
const macbook = {
  id: "pk_1",
  name: "MacBook Pro",
  createdAt: new Date("2026-01-05T12:00:00.000Z"),
};
const refusal = (message: string, code?: string) => ({
  data: null,
  error: { code, message, status: 400, statusText: "Bad Request" },
});

function renderCard(ui: ReactElement) {
  const queryClient = new QueryClient();
  render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
  return { queryClient, user: userEvent.setup() };
}

/** Like Settings, which takes the user from the session query. */
function CurrentProfile() {
  const { data: session } = useSessionQuery();
  return session && <ProfileCard user={session.user} />;
}

const findRemoveButton = () =>
  screen.findByRole("button", { name: /^Remove MacBook Pro/ });

beforeEach(() => {
  vi.resetAllMocks();
  auth.updateUser.mockResolvedValue({ error: null });
  auth.revokeOtherSessions.mockResolvedValue({ error: null });
  auth.passkey.listUserPasskeys.mockResolvedValue({
    data: [macbook],
    error: null,
  });
  auth.passkey.addPasskey.mockResolvedValue({ data: {}, error: null });
  auth.passkey.deletePasskey.mockResolvedValue({ data: {}, error: null });
});

it("saves the trimmed name, and shows it even if the session cannot be refetched", async () => {
  auth.getSession.mockResolvedValueOnce({
    data: { user: alex, session: {} },
    error: null,
  });
  auth.getSession.mockResolvedValue({
    data: null,
    error: { message: "Forbidden", status: 403 }, // Not retried
  });
  const { queryClient, user } = renderCard(<CurrentProfile />);
  const input = await screen.findByRole("textbox", { name: "Name" });

  await user.clear(input);
  await user.type(input, "  Alexandra  ");
  await user.click(screen.getByRole("button", { name: "Save name" }));

  expect(auth.updateUser).toHaveBeenCalledWith({
    name: "Alexandra",
    fetchOptions,
  });
  expect(await screen.findByText("Name saved.")).toBeVisible();
  expect(auth.getSession).toHaveBeenCalledTimes(2);
  expect(input).toHaveValue("Alexandra");

  // Another tab changes it again
  act(() => {
    queryClient.setQueryData(sessionQueryKey, {
      user: { ...alex, name: "Sam" },
      session: {},
    });
  });
  await waitFor(() => expect(input).toHaveValue("Sam"));
  expect(screen.queryByText("Name saved.")).not.toBeInTheDocument();
});

it("does not save a blank name", async () => {
  const { user } = renderCard(<ProfileCard user={alex} />);
  const input = screen.getByRole("textbox", { name: "Name" });

  await user.clear(input);
  await user.type(input, "  ");
  await user.click(screen.getByRole("button", { name: "Save name" }));

  expect(auth.updateUser).not.toHaveBeenCalled();
});

it("keeps the draft and shows the API's reason when saving fails", async () => {
  auth.updateUser.mockResolvedValue(refusal("Reload the page"));
  const { user } = renderCard(<ProfileCard user={alex} />);
  const input = screen.getByRole("textbox", { name: "Name" });

  await user.clear(input);
  await user.type(input, "Sam");
  await user.click(screen.getByRole("button", { name: "Save name" }));

  expect(await screen.findByRole("alert")).toHaveTextContent("Reload the page");
  expect(input).toHaveValue("Sam");
});

it("adds a passkey, lists it and clears the name", async () => {
  const { user } = renderCard(<PasskeysCard user={alex} />);
  await findRemoveButton();
  auth.passkey.listUserPasskeys.mockResolvedValue({
    data: [macbook, { ...macbook, id: "pk_2", name: "Work key" }],
    error: null,
  });
  const input = screen.getByRole("textbox", { name: /^Passkey name/ });

  await user.type(input, " Work key ");
  await user.click(screen.getByRole("button", { name: "Add passkey" }));

  expect(auth.passkey.addPasskey).toHaveBeenCalledWith({
    name: "Work key",
    fetchOptions,
  });
  expect(await screen.findByText("Work key")).toBeVisible();
  expect(screen.getByText("Passkey added.")).toBeVisible();
  expect(input).toHaveValue("");
});

it("shows only the last failure", async () => {
  auth.passkey.addPasskey.mockResolvedValue(
    refusal("Not allowed", "ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY"),
  );
  auth.passkey.deletePasskey.mockResolvedValue(refusal("Passkey not found"));
  const { user } = renderCard(<PasskeysCard user={alex} />);
  const removeButton = await findRemoveButton();

  await user.click(screen.getByRole("button", { name: "Add passkey" }));
  expect(await screen.findByText(/canceled or timed out/)).toBeVisible();

  await user.click(removeButton);
  expect(await screen.findByText("Passkey not found")).toBeVisible();
  expect(screen.queryByText(/canceled or timed out/)).not.toBeInTheDocument();
});

it("asks to log in again when the session is too old to add a passkey", async () => {
  auth.passkey.addPasskey.mockResolvedValue(
    refusal("Session is not fresh", "SESSION_NOT_FRESH"),
  );
  const { user } = renderCard(<PasskeysCard user={alex} />);

  await user.click(await screen.findByRole("button", { name: "Add passkey" }));

  expect(
    await screen.findByRole("button", { name: "Log in again" }),
  ).toBeVisible();
  expect(screen.getByRole("alert")).toHaveTextContent("more than a day ago");
});

it("removes a passkey and keeps the focus in the card", async () => {
  const { user } = renderCard(<PasskeysCard user={alex} />);
  const removeButton = await findRemoveButton();
  auth.passkey.listUserPasskeys.mockResolvedValue({ data: [], error: null });

  await user.click(removeButton);

  expect(auth.passkey.deletePasskey).toHaveBeenCalledWith({
    id: macbook.id,
    fetchOptions,
  });
  expect(await screen.findByText("MacBook Pro removed.")).toBeVisible();
  expect(screen.getByText("No passkeys yet.")).toBeVisible();
  await waitFor(() =>
    expect(screen.getByRole("heading", { name: "Passkeys" })).toHaveFocus(),
  );
});

it("keeps the list when a refresh fails, without a passkey just removed", async () => {
  const workKey = { ...macbook, id: "pk_2", name: "Work key" };
  auth.passkey.listUserPasskeys.mockResolvedValueOnce({
    data: [macbook, workKey],
    error: null,
  });
  auth.passkey.listUserPasskeys.mockResolvedValue({
    data: null,
    error: { message: "Forbidden", status: 403 }, // Not retried
  });
  const { user } = renderCard(<PasskeysCard user={alex} />);

  await user.click(await findRemoveButton());

  expect(await screen.findByText("Could not load passkeys.")).toBeVisible();
  expect(screen.getByText("Work key")).toBeVisible();
  expect(screen.queryByText("MacBook Pro")).not.toBeInTheDocument();
});

it("signs out the other sessions", async () => {
  const { user } = renderCard(<SessionsCard user={alex} />);

  await user.click(
    screen.getByRole("button", { name: "Sign out other sessions" }),
  );

  expect(auth.revokeOtherSessions).toHaveBeenCalledWith({ fetchOptions });
  expect(
    await screen.findByText("Other sessions are signed out."),
  ).toBeVisible();
});

it("shows the reason when signing out other sessions fails", async () => {
  auth.revokeOtherSessions.mockResolvedValue(refusal("Reload the page"));
  const { user } = renderCard(<SessionsCard user={alex} />);

  await user.click(
    screen.getByRole("button", { name: "Sign out other sessions" }),
  );

  expect(await screen.findByRole("alert")).toHaveTextContent("Reload the page");
  expect(
    screen.queryByText("Other sessions are signed out."),
  ).not.toBeInTheDocument();
});
