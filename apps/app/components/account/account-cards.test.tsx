/**
 * @file What the account cards in Settings send and show. The Better Auth client is
 * mocked; some errors are plain objects, as the passkey plugin's are.
 */

import { I18nProvider } from "@lingui/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { beforeEach, expect, it, vi } from "vitest";

import type { User } from "#lib/auth";
import { i18n } from "#lib/i18n";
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
  // No backoff: retries are part of the query, not what these tests check
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retryDelay: 0 } },
  });
  render(
    <I18nProvider i18n={i18n}>
      <QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>
    </I18nProvider>,
  );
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
  vi.stubGlobal("PublicKeyCredential", class {});
  auth.updateUser.mockResolvedValue({ error: null });
  auth.revokeOtherSessions.mockResolvedValue({ error: null });
  auth.passkey.listUserPasskeys.mockResolvedValue({
    data: [macbook],
    error: null,
  });
  auth.passkey.addPasskey.mockResolvedValue({
    data: { id: "pk_new" },
    error: null,
  });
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

it("does not save an unchanged name, even one stored with spaces around it", async () => {
  const { user } = renderCard(
    <ProfileCard user={{ ...alex, name: " Alex " }} />,
  );
  const button = screen.getByRole("button", { name: "Save name" });

  expect(button).toHaveAttribute("aria-disabled", "true");
  await user.click(button);

  expect(auth.updateUser).not.toHaveBeenCalled();
});

it("does not save a blank name", async () => {
  const { user } = renderCard(<ProfileCard user={alex} />);
  const input = screen.getByRole("textbox", { name: "Name" });

  await user.clear(input);
  await user.type(input, "  ");
  await user.click(screen.getByRole("button", { name: "Save name" }));

  expect(auth.updateUser).not.toHaveBeenCalled();
});

it("keeps the draft and says so when saving fails", async () => {
  auth.updateUser.mockResolvedValue(refusal("No"));
  const { user } = renderCard(<ProfileCard user={alex} />);
  const input = screen.getByRole("textbox", { name: "Name" });

  await user.clear(input);
  await user.type(input, "Sam");
  await user.click(screen.getByRole("button", { name: "Save name" }));

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Something went wrong. Please try again.",
  );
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

  // Not as `name`, which the browser would show as the account name
  expect(auth.passkey.addPasskey).toHaveBeenCalledWith({
    context: "Work key",
    fetchOptions,
  });
  expect(await screen.findByText("Work key")).toBeVisible();
  expect(screen.getByText("Passkey added.")).toBeVisible();
  expect(input).toHaveValue("");
});

it("does not start the browser prompt for another user, and hides the list", async () => {
  auth.passkey.listUserPasskeys
    .mockResolvedValueOnce({ data: [macbook], error: null }) // mount
    .mockResolvedValueOnce({
      data: null,
      error: { code: "ANOTHER_USER_SIGNED_IN", status: 409 },
    }) // check before the prompt
    .mockResolvedValue({
      data: null,
      error: { message: "Server error", status: 500 },
    });
  const { user } = renderCard(<PasskeysCard user={alex} />);
  await findRemoveButton();

  await user.click(screen.getByRole("button", { name: "Add passkey" }));

  expect(
    await screen.findByText(/^Another account is now signed in/),
  ).toBeVisible();
  expect(auth.passkey.listUserPasskeys).toHaveBeenNthCalledWith(2, {
    fetchOptions,
  });
  expect(auth.passkey.addPasskey).not.toHaveBeenCalled();
  expect(screen.queryByText("MacBook Pro")).not.toBeInTheDocument();
});

it("shows a plain message, not the browser's technical text, for other WebAuthn errors", async () => {
  auth.passkey.addPasskey.mockResolvedValue(
    refusal("Raw SimpleWebAuthn text", "ERROR_NOT_SUPPORTED"),
  );
  const { user } = renderCard(<PasskeysCard user={alex} />);

  await user.click(await screen.findByRole("button", { name: "Add passkey" }));

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Could not add the passkey. Try again.",
  );
  expect(screen.queryByText("Raw SimpleWebAuthn text")).toBeNull();
});

it("says that the browser does not support passkeys", async () => {
  vi.stubGlobal("PublicKeyCredential", undefined);
  const { user } = renderCard(<PasskeysCard user={alex} />);

  await user.click(await screen.findByRole("button", { name: "Add passkey" }));

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Your browser doesn’t support passkeys.",
  );
  expect(auth.passkey.addPasskey).not.toHaveBeenCalled();
});

it("shows a new passkey when the list failed to load and the add recovers it", async () => {
  auth.passkey.listUserPasskeys.mockResolvedValue({
    data: null,
    error: { message: "Server error", status: 500 },
  });
  const { user } = renderCard(<PasskeysCard user={alex} />);
  expect(await screen.findByText("Could not load passkeys.")).toBeVisible();

  auth.passkey.listUserPasskeys
    .mockResolvedValueOnce({ data: [macbook], error: null }) // the check
    .mockResolvedValue({
      data: null,
      error: { message: "Server error", status: 500 },
    }); // the refresh after adding
  auth.passkey.addPasskey.mockResolvedValue({
    data: { ...macbook, id: "pk_2", name: "Work key" },
    error: null,
  });

  await user.click(screen.getByRole("button", { name: "Add passkey" }));

  expect(await screen.findByText("Work key")).toBeVisible();
});

it("does not refetch the list after the check refuses access", async () => {
  const { queryClient, user } = renderCard(<PasskeysCard user={alex} />);
  await findRemoveButton();
  auth.passkey.listUserPasskeys.mockResolvedValueOnce({
    data: null,
    error: { message: "Forbidden", status: 403 },
  });

  await user.click(screen.getByRole("button", { name: "Add passkey" }));
  await waitFor(() => expect(queryClient.isFetching()).toBe(0));

  // The mount and the check only: a refetch would repeat the refusal
  expect(auth.passkey.listUserPasskeys).toHaveBeenCalledTimes(2);
  expect(auth.passkey.addPasskey).not.toHaveBeenCalled();
});

it("shows only the last failure", async () => {
  auth.passkey.addPasskey.mockResolvedValue(
    refusal("Not allowed", "ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY"),
  );
  auth.passkey.deletePasskey.mockResolvedValue(
    refusal("No", "PASSKEY_NOT_FOUND"),
  );
  const { user } = renderCard(<PasskeysCard user={alex} />);
  const removeButton = await findRemoveButton();

  await user.click(screen.getByRole("button", { name: "Add passkey" }));
  expect(await screen.findByText(/canceled or timed out/)).toBeVisible();

  await user.click(removeButton);
  expect(await screen.findByText(/^This passkey was not found/)).toBeVisible();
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

it("keeps the rows, without the removed passkey, when a refresh fails", async () => {
  const workKey = { ...macbook, id: "pk_2", name: "Work key" };
  auth.passkey.listUserPasskeys.mockResolvedValueOnce({
    data: [macbook, workKey],
    error: null,
  });
  auth.passkey.listUserPasskeys.mockResolvedValue({
    data: null,
    error: { message: "Server error", status: 500 },
  });
  const { user } = renderCard(<PasskeysCard user={alex} />);

  await user.click(await findRemoveButton());

  expect(await screen.findByText("Could not load passkeys.")).toBeVisible();
  expect(screen.getByText("Work key")).toBeVisible();
  expect(screen.queryByText("MacBook Pro")).not.toBeInTheDocument();
});

it("shows a new passkey even when the refresh after adding it fails", async () => {
  auth.passkey.listUserPasskeys
    .mockResolvedValueOnce({ data: [], error: null }) // mount
    .mockResolvedValueOnce({ data: [], error: null }); // check before the prompt
  auth.passkey.listUserPasskeys.mockResolvedValue({
    data: null,
    error: { message: "Server error", status: 500 },
  });
  auth.passkey.addPasskey.mockResolvedValue({
    data: { ...macbook, id: "pk_2", name: "Work key" },
    error: null,
  });
  const { user } = renderCard(<PasskeysCard user={alex} />);

  await user.click(await screen.findByRole("button", { name: "Add passkey" }));

  expect(await screen.findByText("Work key")).toBeVisible();
  // After the retries, which the refetch makes
  expect(await screen.findByText("Could not load passkeys.")).toBeVisible();
  expect(screen.queryByText("No passkeys yet.")).not.toBeInTheDocument();
});

it("moves the focus to the heading at once, not after the refresh", async () => {
  const workKey = { ...macbook, id: "pk_2", name: "Work key" };
  auth.passkey.listUserPasskeys.mockResolvedValueOnce({
    data: [macbook, workKey],
    error: null,
  });
  auth.passkey.listUserPasskeys.mockReturnValue(new Promise(() => {}));
  const { user } = renderCard(<PasskeysCard user={alex} />);

  await user.click(await findRemoveButton());

  await waitFor(() =>
    expect(screen.getByRole("heading", { name: "Passkeys" })).toHaveFocus(),
  );
});

it("keeps the Remove label while removing, and names the state", async () => {
  auth.passkey.deletePasskey.mockReturnValue(new Promise(() => {}));
  const { user } = renderCard(<PasskeysCard user={alex} />);

  await user.click(await findRemoveButton());

  const button = await screen.findByRole("button", {
    name: /\(removing\)$/,
  });
  expect(button).toHaveTextContent(/^Remove$/);
});

it("hides the cached list when access to it is denied", async () => {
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
  expect(screen.queryByText("Work key")).not.toBeInTheDocument();
  expect(screen.queryByText("MacBook Pro")).not.toBeInTheDocument();
});

it("clears a failed add once the name changes", async () => {
  auth.passkey.addPasskey.mockResolvedValue(refusal("No", "PASSKEY_NOT_FOUND"));
  const { user } = renderCard(<PasskeysCard user={alex} />);

  await user.click(await screen.findByRole("button", { name: "Add passkey" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "This passkey was not found.",
  );

  await user.type(
    screen.getByRole("textbox", { name: "Passkey name (optional)" }),
    "W",
  );

  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("keeps the prompt to log in again when the name changes", async () => {
  auth.passkey.addPasskey.mockResolvedValue(
    refusal("Session is not fresh", "SESSION_NOT_FRESH"),
  );
  const { user } = renderCard(<PasskeysCard user={alex} />);

  await user.click(await screen.findByRole("button", { name: "Add passkey" }));
  await screen.findByRole("button", { name: "Log in again" });

  await user.type(
    screen.getByRole("textbox", { name: "Passkey name (optional)" }),
    "W",
  );

  expect(screen.getByRole("button", { name: "Log in again" })).toBeVisible();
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

it("says so when signing out other sessions fails", async () => {
  auth.revokeOtherSessions.mockResolvedValue(refusal("No"));
  const { user } = renderCard(<SessionsCard user={alex} />);

  await user.click(
    screen.getByRole("button", { name: "Sign out other sessions" }),
  );

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Something went wrong. Please try again.",
  );
  expect(
    screen.queryByText("Other sessions are signed out."),
  ).not.toBeInTheDocument();
});

it("keeps the list hidden when a later refresh fails", async () => {
  const workKey = { ...macbook, id: "pk_2", name: "Work key" };
  auth.passkey.listUserPasskeys
    .mockResolvedValueOnce({ data: [macbook, workKey], error: null })
    .mockResolvedValueOnce({
      data: null,
      error: { message: "Conflict", status: 409 },
    })
    .mockResolvedValue({
      data: null,
      error: { message: "Server error", status: 500 },
    });
  const { queryClient, user } = renderCard(<PasskeysCard user={alex} />);

  await user.click(await findRemoveButton()); // The refresh is refused
  expect(await screen.findByText("Could not load passkeys.")).toBeVisible();

  // The add checks the user first, and the refresh afterwards fails on every
  // attempt: the mount, the remove refresh, the check, and one call plus three retries
  await user.click(screen.getByRole("button", { name: "Add passkey" }));
  await waitFor(() =>
    expect(auth.passkey.listUserPasskeys).toHaveBeenCalledTimes(7),
  );
  await waitFor(() => expect(queryClient.isFetching()).toBe(0));

  expect(screen.getByText("Could not load passkeys.")).toBeVisible();
  expect(screen.queryByText("Work key")).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: /^Remove/ }),
  ).not.toBeInTheDocument();
});

// The session refetch never answers, so the save must not wait for it
it("settles the name save at once, even while the session is refetched", async () => {
  auth.getSession.mockResolvedValueOnce({
    data: { user: alex, session: {} },
    error: null,
  });
  auth.getSession.mockReturnValue(new Promise(() => {}));
  const user = userEvent.setup();
  renderCard(<CurrentProfile />);
  const input = await screen.findByRole("textbox", { name: "Name" });

  await user.clear(input);
  await user.type(input, "Alexandra");
  await user.click(screen.getByRole("button", { name: "Save name" }));

  expect(await screen.findByText("Name saved.")).toBeVisible();
});

function CurrentSessions() {
  useSessionQuery();
  return <SessionsCard user={alex} />;
}

it("settles the sign-out at once, even while the session is refetched", async () => {
  auth.getSession.mockResolvedValueOnce({
    data: { user: alex, session: {} },
    error: null,
  });
  auth.getSession.mockReturnValue(new Promise(() => {}));
  const user = userEvent.setup();
  renderCard(<CurrentSessions />);
  await waitFor(() => expect(auth.getSession).toHaveBeenCalledTimes(1));

  await user.click(
    screen.getByRole("button", { name: "Sign out other sessions" }),
  );

  expect(
    await screen.findByText("Other sessions are signed out."),
  ).toBeVisible();
});
