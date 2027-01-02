/** @file The login passkey button: the message a failed prompt shows, and its focus while its own request runs. The plugin is mocked. */

import { I18nProvider } from "@lingui/react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { beforeEach, expect, it, onTestFinished, vi } from "vitest";

import { i18n } from "#lib/i18n";

import { PasskeyLogin } from "./passkey-login";

const { auth } = vi.hoisted(() => ({
  auth: { signIn: { passkey: vi.fn() } },
}));

vi.mock("#lib/auth", () => ({ auth }));

const failed = (code: string | undefined, message: string) => ({
  data: null,
  error: { code, message, status: 400, statusText: "Bad Request" },
});

// Like the auth form: the parent is busy while the passkey request runs
function Harness({
  onSuccess,
  onError,
}: {
  onSuccess: () => void;
  onError: (error: string | null) => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <I18nProvider i18n={i18n}>
      <PasskeyLogin
        isDisabled={busy}
        onLoadingChange={setBusy}
        onSuccess={onSuccess}
        onError={(error) => onError(error && i18n.t(error))}
      />
    </I18nProvider>
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("PublicKeyCredential", class {});
});

it.each(["ERROR_CEREMONY_ABORTED", "ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY"])(
  "says the prompt was canceled for %s, not Better Auth's message",
  async (code) => {
    auth.signIn.passkey.mockResolvedValue(failed(code, "Auth cancelled"));
    const onError = vi.fn();
    const user = userEvent.setup();
    render(<Harness onSuccess={vi.fn()} onError={onError} />);

    await user.click(
      screen.getByRole("button", { name: "Log in with passkey" }),
    );

    expect(onError).toHaveBeenLastCalledWith(
      "Passkey authentication was canceled or timed out.",
    );
  },
);

it("does not call another WebAuthn failure a cancel", async () => {
  auth.signIn.passkey.mockResolvedValue(
    failed("ERROR_INVALID_RP_ID", "Auth cancelled"),
  );
  const onError = vi.fn();
  const user = userEvent.setup();
  render(<Harness onSuccess={vi.fn()} onError={onError} />);

  await user.click(screen.getByRole("button", { name: "Log in with passkey" }));

  expect(onError).toHaveBeenLastCalledWith(
    "Passkey login could not be completed. Try again.",
  );
});

it("asks to try again when the verification fails, without blaming the user", async () => {
  auth.signIn.passkey.mockResolvedValue(failed("AUTH_CANCELLED", "Cancelled"));
  const onError = vi.fn();
  const user = userEvent.setup();
  render(<Harness onSuccess={vi.fn()} onError={onError} />);

  await user.click(screen.getByRole("button", { name: "Log in with passkey" }));

  expect(onError).toHaveBeenLastCalledWith(
    "Passkey login could not be completed. Try again.",
  );
});

it("says why the server refused a passkey", async () => {
  // A 401 that does not mean signed out
  auth.signIn.passkey.mockResolvedValue({
    data: null,
    error: { status: 401, code: "PASSKEY_NOT_FOUND", message: "Not found" },
  });
  const onError = vi.fn();
  const user = userEvent.setup();
  render(<Harness onSuccess={vi.fn()} onError={onError} />);

  await user.click(screen.getByRole("button", { name: "Log in with passkey" }));

  expect(onError).toHaveBeenLastCalledWith(
    "This passkey was not found. It may have been removed.",
  );
});

it.each([
  ["Load failed", "Network error. Please check your connection and try again."],
  // A bug must not blame the connection
  [
    "undefined is not an object",
    "Passkey login could not be completed. Try again.",
  ],
])("logs the rejection “%s”, and says “%s”", async (text, message) => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  onTestFinished(() => log.mockRestore());
  const error = new TypeError(text);
  auth.signIn.passkey.mockRejectedValue(error);
  const onError = vi.fn();
  const user = userEvent.setup();
  render(<Harness onSuccess={vi.fn()} onError={onError} />);

  await user.click(screen.getByRole("button", { name: "Log in with passkey" }));

  expect(onError).toHaveBeenLastCalledWith(message);
  expect(log).toHaveBeenCalledWith("Passkey login error:", error);
});

it("keeps its focus while its own request runs, and after a cancel", async () => {
  let finish: (value: unknown) => void = () => {};
  auth.signIn.passkey.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const onError = vi.fn();
  const user = userEvent.setup();
  render(<Harness onSuccess={vi.fn()} onError={onError} />);
  const button = screen.getByRole("button", { name: "Log in with passkey" });

  await user.click(button);
  expect(button).toHaveFocus();
  expect(button).toBeEnabled();
  expect(button).toHaveAttribute("aria-disabled", "true");

  await user.keyboard("{Enter}");
  expect(auth.signIn.passkey).toHaveBeenCalledTimes(1);

  finish(failed("ERROR_CEREMONY_ABORTED", "Auth cancelled"));
  await waitFor(() =>
    expect(onError).toHaveBeenLastCalledWith(
      "Passkey authentication was canceled or timed out.",
    ),
  );
  expect(button).toHaveFocus();
  expect(button).not.toHaveAttribute("aria-disabled", "true");
});
