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
import { expect, it, vi } from "vitest";

import { auth } from "#lib/auth";
import { socialProvidersQueryKey } from "#lib/queries/config";
import { sessionQueryKey } from "#lib/queries/session";
import { routeTree } from "#lib/routeTree.gen";

// Fails to mount under Vitest, and is irrelevant here
vi.mock("#components/devtools", () => ({ Devtools: () => null }));

vi.mock("#lib/auth", () => ({
  auth: {
    signIn: { social: vi.fn(() => new Promise(() => {})) },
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
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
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
    "Too many requests.",
  );
  expect(field).toHaveAccessibleDescription(
    "Too many requests. Use the email address that received the invitation.",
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
function showPage(persisted: boolean) {
  const event = new Event("pageshow");
  Object.assign(event, { persisted });
  act(() => void window.dispatchEvent(event));
}

/** Answers the next Google sign-in when told to. */
function holdGoogle() {
  const answer =
    Promise.withResolvers<Awaited<ReturnType<typeof auth.signIn.social>>>();
  vi.mocked(auth.signIn.social).mockReturnValueOnce(answer.promise);
  return (value: object) =>
    act(async () => answer.resolve(value as Awaited<typeof answer.promise>));
}

const redirect = {
  data: { url: "https://accounts.google.com/", redirect: true },
};
const failure = { error: { message: "No Google" } };

it.each([
  ["/login", ["Google", "email", "passkey"]],
  ["/signup", ["Google", "email"]],
])(
  "lets the user sign in again after Back from Google on %s",
  async (path, methods) => {
    renderAuthPage(path, ["google"]);
    const google = await screen.findByRole("button", { name: /Google$/ });
    const buttons = methods.map((name) =>
      screen.getByRole("button", { name: new RegExp(`${name}$`) }),
    );
    const expectBusy = () => buttons.forEach((b) => expect(b).toBeDisabled());
    const expectReady = () => buttons.forEach((b) => expect(b).toBeEnabled());

    let answer = holdGoogle();
    fireEvent.click(google);
    await answer(redirect);
    showPage(false);
    expectBusy();
    showPage(true);
    expectReady();

    // The first redirect is over, so it must not end the second attempt early
    answer = holdGoogle();
    fireEvent.click(google);
    showPage(true);
    expectBusy();
    await answer(failure);
    expectReady();
  },
);

it("stays busy after Back while the Google request is still running", async () => {
  renderAuthPage("/login", ["google"]);
  const google = await screen.findByRole("button", { name: /Google$/ });
  const email = screen.getByRole("button", { name: /email$/ });
  const answer = holdGoogle();
  fireEvent.click(google);
  showPage(true);
  expect(email).toBeDisabled();

  await answer(failure);
  expect(email).toBeEnabled();
  expect(screen.getByRole("alert")).toHaveTextContent("No Google");
});
