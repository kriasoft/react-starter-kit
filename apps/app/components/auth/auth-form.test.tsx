import { I18nProvider } from "@lingui/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { expect, it, onTestFinished, vi } from "vitest";

import { auth } from "#lib/auth";
import { i18n } from "#lib/i18n";
import { socialProvidersQueryKey } from "#lib/queries/config";
import { sessionQueryKey } from "#lib/queries/session";
import { routeTree } from "#lib/routeTree.gen";

// Fails to mount under Vitest, and is irrelevant here
vi.mock("#components/devtools", () => ({ Devtools: () => null }));

vi.mock("#lib/auth", () => ({
  auth: {
    signIn: { social: vi.fn(() => new Promise(() => {})), passkey: vi.fn() },
    emailOtp: {
      sendVerificationOtp: vi.fn(async () => ({
        error: { message: "Too many requests.", status: 429 },
      })),
    },
  },
}));

function renderAuthPage(url: string, providers: string[] = []) {
  const queryClient = new QueryClient();
  queryClient.setQueryData(sessionQueryKey, null);
  queryClient.setQueryData(socialProvidersQueryKey, providers);

  const router = createRouter({
    routeTree,
    context: { queryClient },
    history: createMemoryHistory({
      initialEntries: [url],
    }),
  });

  render(
    <I18nProvider i18n={i18n}>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </I18nProvider>,
  );

  return router;
}

it.each([
  ["/login", "Sign up", "/signup"],
  ["/signup", "Log in", "/login"],
])("keeps only returnTo when switching from %s", async (from, link, to) => {
  const returnTo = "/settings?tab=profile#account";

  const router = renderAuthPage(
    `${from}?returnTo=${encodeURIComponent(returnTo)}&other=1`,
  );
  fireEvent.click(await screen.findByRole("link", { name: link }));

  await waitFor(() => expect(router.state.location.pathname).toBe(to));
  expect(router.state.location.search).toEqual({ returnTo });
});

it.each(["/login", "/signup"])(
  "labels the email field inside main on %s",
  async (path) => {
    renderAuthPage(path);
    const main = await screen.findByRole("main");
    fireEvent.click(
      screen.getByRole("button", { name: "Continue with email" }),
    );
    expect(main).toContainElement(
      screen.getByRole("textbox", { name: "Email address" }),
    );
  },
);

it.each(["/login", "/signup"])(
  "asks for the invited address on %s from an invitation only",
  async (path) => {
    const hint = "Use the email address that received the invitation.";
    const router = renderAuthPage(`${path}?returnTo=%2Finvite%2Fabc`);
    expect(await screen.findByText(hint)).toBeVisible();
    fireEvent.click(
      screen.getByRole("button", { name: "Continue with email" }),
    );
    expect(screen.getByRole("textbox")).toHaveAccessibleDescription(hint);

    await act(() =>
      router.navigate({ to: path, search: { returnTo: "/members" } }),
    );
    expect(screen.queryByText(hint)).not.toBeInTheDocument();
  },
);

it("describes the email field with the error and the hint", async () => {
  renderAuthPage("/login?returnTo=%2Finvite%2Fabc");
  const continueWithEmail = { name: "Continue with email" };
  fireEvent.click(await screen.findByRole("button", continueWithEmail));
  const field = screen.getByRole("textbox", { name: "Email address" });
  fireEvent.change(field, { target: { value: "alex@example.com" } });
  fireEvent.click(screen.getByRole("button", continueWithEmail));

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Too many attempts. Please try again later.",
  );
  expect(field).toHaveAccessibleDescription(
    "Too many attempts. Please try again later. Use the email address that received the invitation.",
  );
});

it("names a lost connection", async () => {
  vi.mocked(auth.emailOtp.sendVerificationOtp).mockRejectedValueOnce(
    new TypeError("Failed to fetch"),
  );
  renderAuthPage("/login");
  const continueWithEmail = { name: "Continue with email" };
  fireEvent.click(await screen.findByRole("button", continueWithEmail));
  fireEvent.change(screen.getByRole("textbox"), {
    target: { value: "alex@example.com" },
  });
  fireEvent.click(screen.getByRole("button", continueWithEmail));

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Network error. Please check your connection and try again.",
  );
});

it("shows a failed method below the buttons", async () => {
  vi.stubGlobal("PublicKeyCredential", class {});
  onTestFinished(() => void vi.unstubAllGlobals());
  vi.mocked(auth.signIn.passkey).mockRejectedValueOnce(
    new TypeError("Failed to fetch"),
  );
  renderAuthPage("/login");
  const passkey = await screen.findByRole("button", { name: /passkey$/ });
  fireEvent.click(passkey);

  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent(/^Network error/);
  expect(passkey.compareDocumentPosition(alert)).toBe(
    Node.DOCUMENT_POSITION_FOLLOWING,
  );
});

it("moves the focus to the email method on the way back to it", async () => {
  renderAuthPage("/login");
  const continueWithEmail = { name: "Continue with email" };
  const method = await screen.findByRole("button", continueWithEmail);
  expect(method).not.toHaveFocus();
  fireEvent.click(method);
  fireEvent.click(screen.getByRole("button", { name: "Back to login" }));
  expect(screen.getByRole("button", continueWithEmail)).toHaveFocus();
});

it.each([
  ["/login", "Sign up"],
  ["/signup", "Log in"],
])("blocks navigation during Google sign-in on %s", async (path, link) => {
  const router = renderAuthPage(path, ["google"]);
  const google = await screen.findByRole("button", {
    name: "Continue with Google",
  });
  const navigate = vi.spyOn(router, "navigate");
  fireEvent.click(google);

  for (const name of ["Go to homepage", link]) {
    const anchor = screen.getByRole("link", { name });
    expect(anchor).toHaveAttribute("aria-disabled", "true");
    expect(anchor).not.toHaveAttribute("href");
    fireEvent.click(anchor);
  }
  expect(navigate).not.toHaveBeenCalled();
});

/** What the browser reports on a first load, or on Back to a page it kept. */
function firePageShow(persisted: boolean) {
  const event = new Event("pageshow");
  Object.assign(event, { persisted });
  act(() => void window.dispatchEvent(event));
}

it.each([
  ["/login", ["Google", "email", "passkey"]],
  ["/signup", ["Google", "email"]],
])("unlocks the form after Back from Google on %s", async (path, methods) => {
  renderAuthPage(path, ["google"]);
  const google = await screen.findByRole("button", { name: /Google$/ });
  const buttons = methods.map((name) =>
    screen.getByRole("button", { name: new RegExp(`${name}$`) }),
  );
  const expectBusy = () => buttons.forEach((b) => expect(b).toBeDisabled());

  vi.mocked(auth.signIn.social).mockResolvedValueOnce({
    data: { url: "https://accounts.google.com/", redirect: true },
    error: null,
  });
  await act(async () => void fireEvent.click(google));
  firePageShow(false);
  expectBusy();
  firePageShow(true);
  buttons.forEach((b) => expect(b).toBeEnabled());

  // This request is still running, so Back must not unlock the form
  fireEvent.click(google);
  firePageShow(true);
  expectBusy();
});
