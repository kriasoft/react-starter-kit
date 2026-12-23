import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { OtpVerification } from "./otp-verification";

// Hoisted, because the auth client captures `fetch` when it is imported
const fetchMock = vi.hoisted(() => {
  const mock = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", mock);
  return mock;
});

beforeEach(() => {
  // Only what the countdown uses, so the auth client's async work still runs
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
});

afterEach(() => {
  vi.useRealTimers();
});

function setup() {
  const onError = vi.fn();
  render(
    <OtpVerification
      email="user@example.com"
      onSuccess={vi.fn()}
      onError={onError}
      onCancel={vi.fn()}
    />,
  );
  fireEvent.change(screen.getByRole("textbox"), {
    target: { value: "123456" },
  });
  return { onError };
}

const resendButton = () => screen.getByRole("button", { name: /^Resend code/ });

// The input is enabled before the effects that restore focus and start the
// countdown. `waitFor` cannot wait for those: it polls with the faked
// `setInterval`, and focus is no DOM mutation. An empty `act` runs them.
async function waitForRequestEnd() {
  await waitFor(() => expect(screen.getByRole("textbox")).toBeEnabled());
  await act(async () => {});
}

// Browsers do this when the focused control is disabled. Happy DOM does not, and
// ignores `blur()` on a disabled element, hence the detour.
function dropFocus() {
  const button = document.body.appendChild(document.createElement("button"));
  button.focus();
  button.blur();
  button.remove();
  expect(document.body).toHaveFocus();
}

async function clickResend(response: Response) {
  fetchMock.mockResolvedValueOnce(response);
  resendButton().focus();
  fireEvent.click(resendButton());
  // In flight, so the wait below cannot pass early
  expect(screen.getByRole("textbox")).toBeDisabled();
  dropFocus();
  await waitForRequestEnd();
}

const rateLimited = (headers?: HeadersInit) =>
  Response.json(
    { message: "Too many email requests. Try again in 12 minutes." },
    { status: 429, headers },
  );

it.each([
  ["Retry-After", { "Retry-After": "3599" }, "59:59"],
  ["X-Retry-After", { "X-Retry-After": "45" }, "0:45"],
  ["no header", undefined, "0:30"],
  ["a zero Retry-After", { "Retry-After": "0" }, "0:30"],
  ["a negative Retry-After", { "Retry-After": "-5" }, "0:30"],
  ["an infinite Retry-After", { "Retry-After": "Infinity" }, "0:30"],
])("disables resend after a 429 with %s", async (_, headers, countdown) => {
  const { onError } = setup();
  await clickResend(rateLimited(headers));

  expect(resendButton()).toBeDisabled();
  expect(resendButton()).toHaveTextContent(`Resend code in ${countdown}`);

  // Names no wait, so it is still true when the countdown ends
  expect(onError).toHaveBeenLastCalledWith(
    "Too many requests. No new code was sent.",
  );

  // The previous code can still be entered
  expect(screen.getByRole("textbox")).toHaveValue("123456");
  expect(screen.getByRole("textbox")).toHaveFocus();
  expect(screen.getByRole("button", { name: "Verify code" })).toBeEnabled();
});

it("counts down to the deadline when timers were suspended", async () => {
  setup();
  await clickResend(rateLimited({ "Retry-After": "3600" }));

  vi.setSystemTime(Date.now() + 3_598_000);
  act(() => vi.advanceTimersByTime(1000));
  expect(resendButton()).toHaveTextContent("Resend code in 0:01");

  act(() => vi.advanceTimersByTime(1000));
  expect(resendButton()).toBeEnabled();
  expect(resendButton()).toHaveTextContent(/^Resend code$/);
});

it("keeps the code and allows another resend after a server error", async () => {
  const { onError } = setup();
  await clickResend(
    Response.json({ message: "Service unavailable" }, { status: 503 }),
  );

  expect(onError).toHaveBeenLastCalledWith("Service unavailable");
  expect(screen.getByRole("textbox")).toHaveValue("123456");
  expect(resendButton()).toBeEnabled();
});

it("clears and focuses the input, then waits 30 seconds after a resend", async () => {
  setup();
  await clickResend(Response.json({ success: true }));

  expect(screen.getByRole("textbox")).toHaveValue("");
  expect(screen.getByRole("textbox")).toHaveFocus();
  act(() => vi.advanceTimersByTime(29_000));
  expect(resendButton()).toBeDisabled();
  act(() => vi.advanceTimersByTime(1000));
  expect(resendButton()).toBeEnabled();
});

it.each(["123 456", "123-456"])("accepts the formatted code %s", (value) => {
  setup();
  const input = screen.getByRole("textbox", { name: "Verification code" });
  // A native limit would cut the paste, which `fireEvent` does not simulate
  expect(input).not.toHaveAttribute("maxlength");

  fireEvent.change(input, { target: { value: "" } });
  expect(screen.getByRole("button", { name: "Verify code" })).toBeDisabled();
  fireEvent.change(input, { target: { value } });

  expect(input).toHaveValue("123456");
  expect(screen.getByRole("button", { name: "Verify code" })).toBeEnabled();
});

async function submitInvalidCode(whileInFlight: () => void) {
  const { promise, resolve } = Promise.withResolvers<Response>();
  fetchMock.mockReturnValueOnce(promise);
  const input = screen.getByRole("textbox");
  input.focus();
  fireEvent.click(screen.getByRole("button", { name: "Verify code" }));
  expect(input).toBeDisabled();
  whileInFlight();
  resolve(
    Response.json(
      { code: "INVALID_OTP", message: "Invalid OTP" },
      { status: 400 },
    ),
  );
  await waitForRequestEnd();
}

it("keeps the code and restores focus after an invalid code", async () => {
  const { onError } = setup();
  await submitInvalidCode(dropFocus);

  expect(onError).toHaveBeenLastCalledWith("Invalid OTP");
  expect(screen.getByRole("textbox")).toHaveValue("123456");
  expect(screen.getByRole("textbox")).toHaveFocus();
});

it("leaves focus the user moved during verification", async () => {
  setup();
  render(<button type="button">Elsewhere</button>);
  const elsewhere = screen.getByRole("button", { name: "Elsewhere" });
  await submitInvalidCode(() => elsewhere.focus());

  expect(screen.getByRole("textbox")).toHaveValue("123456");
  expect(elsewhere).toHaveFocus();
});
