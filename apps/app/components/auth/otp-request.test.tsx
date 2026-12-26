/** @file The email and code steps on the real pages, reloads included. */

import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { failure, fetchMock, renderApp, server } from "#components/test-app";

beforeEach(() => {
  server.user = null;
  server.override = (path) =>
    path === "/email-otp/send-verification-otp"
      ? Response.json({ success: true })
      : undefined;
  vi.useFakeTimers({ toFake: ["Date"] });
});

afterEach(() => {
  vi.useRealTimers();
});

const sendCount = () =>
  fetchMock.mock.calls.filter(([url]) =>
    String(url).includes("send-verification-otp"),
  ).length;

async function requestCode(url: string) {
  const app = await renderApp(url);
  fireEvent.click(await screen.findByRole("button", { name: /with email/ }));
  fireEvent.change(screen.getByLabelText("Email address"), {
    target: { value: "Alex@example.com" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Continue with email" }));
  await screen.findByLabelText("Verification code");
  return app;
}

/** What a reload does to the page: everything goes but the session storage. */
async function reload(url: string) {
  cleanup();
  await renderApp(url);
}

it.each(["/login", "/signup?returnTo=%2Finvite%2Fabc"])(
  "returns to the code step and its countdown after a reload of %s",
  async (url) => {
    await requestCode(url);
    vi.setSystemTime(Date.now() + 10_000);
    await reload(url);

    expect(await screen.findByLabelText("Verification code")).toHaveValue("");
    expect(screen.getByText("alex@example.com")).toBeVisible();
    expect(
      screen.getByRole("button", { name: /^Resend code in 0:(20|19)$/ }),
    ).toBeDisabled();
    expect(sendCount()).toBe(1);
  },
);

it("counts wrong guesses across a reload", async () => {
  await requestCode("/login");
  const { override } = server;
  server.override = (path) =>
    path === "/sign-in/email-otp"
      ? failure(400, "INVALID_OTP")
      : override?.(path);
  const guess = async () => {
    fireEvent.change(await screen.findByLabelText("Verification code"), {
      target: { value: "111111" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Verify code" }));
    return screen.findByRole("alert");
  };
  await guess();
  await waitFor(() =>
    expect(screen.getByLabelText("Verification code")).toBeEnabled(),
  );
  await guess();
  await reload("/login");
  expect(await guess()).toHaveTextContent(/^Too many wrong codes/);
});

it("starts over once the code has expired", async () => {
  await requestCode("/login");
  vi.setSystemTime(Date.now() + 300_000);
  await reload("/login");

  await screen.findByRole("heading", { name: /^Log in to/ });
  expect(sessionStorage).toHaveLength(0);
});

it("starts over when the code no longer works", async () => {
  await requestCode("/login");
  server.override = (path) =>
    path === "/sign-in/email-otp"
      ? failure(403, "TOO_MANY_ATTEMPTS")
      : undefined;
  fireEvent.change(screen.getByLabelText("Verification code"), {
    target: { value: "482901" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Verify code" }));
  await screen.findByRole("button", { name: "Get a new code" });

  await reload("/login");
  await screen.findByRole("heading", { name: /^Log in to/ });
});

it("starts over on a page for another purpose", async () => {
  await requestCode("/login");
  await reload("/login?returnTo=%2Finvite%2Fabc");
  await screen.findByRole("heading", { name: /^Log in to/ });
});

it("forgets the address on going back, but not a code that still works", async () => {
  await requestCode("/login");
  vi.setSystemTime(Date.now() + 60_000); // Resending would be possible
  fireEvent.click(screen.getByRole("button", { name: "Back to email" }));
  expect(sessionStorage).toHaveLength(0);

  // Another request could be past the limit, and keep the user from the code step
  fireEvent.click(screen.getByRole("button", { name: "Continue with email" }));
  await screen.findByLabelText("Verification code");
  expect(sendCount()).toBe(1);
  expect(sessionStorage).toHaveLength(1);

  fireEvent.click(screen.getByRole("button", { name: "Back to email" }));
  fireEvent.change(screen.getByLabelText("Email address"), {
    target: { value: "sam@example.com" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Continue with email" }));
  await screen.findByText("sam@example.com");
  expect(sendCount()).toBe(2);
});

it("never stores the code, and forgets the address after sign-in", async () => {
  await requestCode("/login");
  fireEvent.change(screen.getByLabelText("Verification code"), {
    target: { value: "482901" },
  });
  expect(sessionStorage.getItem("otp-request")).toContain("alex@example.com");
  expect(sessionStorage.getItem("otp-request")).not.toContain("482901");

  server.override = (path) =>
    path === "/sign-in/email-otp" ? Response.json({ token: "t" }) : undefined;
  fireEvent.click(screen.getByRole("button", { name: "Verify code" }));
  await waitFor(() => expect(sessionStorage).toHaveLength(0));
});

it("keeps the countdown while the page changes after sign-in", async () => {
  await requestCode("/login");
  fireEvent.change(screen.getByLabelText("Verification code"), {
    target: { value: "482901" },
  });
  server.override = (path) => {
    if (path === "/sign-in/email-otp") return Response.json({ token: "t" });
    if (path === "/get-session") return new Promise<Response>(() => {});
  };
  fireEvent.click(screen.getByRole("button", { name: "Verify code" }));
  await waitFor(() => expect(sessionStorage).toHaveLength(0));
  expect(screen.getByRole("button", { name: /^Resend code in/ })).toBeVisible();
});

it("asks to reload when the page fails to change after sign-in, which then works", async () => {
  const { router } = await requestCode("/login");
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(router, "invalidate").mockRejectedValueOnce(new Error("Failed"));
  fireEvent.change(screen.getByLabelText("Verification code"), {
    target: { value: "482901" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Verify code" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "You’re signed in, but the app didn’t load. Reload the page.",
  );

  await reload("/login");
  expect(await screen.findByText(/^Signed in as/)).toHaveTextContent(
    "alex@example.com",
  );
});

it("gives the focus back to the address when no code could be requested", async () => {
  server.override = () => failure(503, "UNAVAILABLE");
  await renderApp("/login");
  fireEvent.click(await screen.findByRole("button", { name: /with email/ }));
  const field = screen.getByLabelText("Email address");
  fireEvent.change(field, { target: { value: "alex@example.com" } });
  // Browsers drop the focus of a disabled input, Happy DOM does not
  field.blur();
  fireEvent.click(screen.getByRole("button", { name: "Continue with email" }));
  await screen.findByRole("alert");
  await waitFor(() => expect(field).toHaveFocus());
});
