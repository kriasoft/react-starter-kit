import { msg, plural } from "@lingui/core/macro";
import { I18nProvider } from "@lingui/react";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useState } from "react";
import {
  afterEach,
  beforeEach,
  expect,
  it,
  type Mock,
  onTestFinished,
  vi,
} from "vitest";

import { i18n } from "#lib/i18n";

import type { OtpRequest } from "./otp-request";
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

const onLoadingChange = vi.fn<(loading: boolean) => void>();

function setup({ resendInSeconds = 0, expiresInSeconds = 300 } = {}) {
  const onRequestChange = vi.fn();
  function Step() {
    const [request, setRequest] = useState<OtpRequest>({
      email: "user@example.com",
      resendAt: Date.now() + resendInSeconds * 1000,
      expiresAt: Date.now() + expiresInSeconds * 1000,
      failedAttempts: 0,
    });
    onRequestChange.mockImplementation(setRequest);
    return (
      <OtpVerification
        request={request}
        onRequestChange={onRequestChange}
        onSuccess={vi.fn()}
        onLoadingChange={onLoadingChange}
      />
    );
  }
  render(
    <I18nProvider i18n={i18n}>
      <Step />
    </I18nProvider>,
  );
  typeCode("123456");
  return { onRequestChange };
}

const codeField = () => screen.getByRole("textbox");
const typeCode = (value: string) =>
  fireEvent.change(codeField(), { target: { value } });

const resendButton = () =>
  screen.getByRole("button", { name: /^(Resend code|Get a new code)/ });

// The request ends before the effect that restores focus. `waitFor` cannot wait for
// that: it polls with the faked `setInterval`, and focus is no DOM mutation. An empty
// `act` runs it.
async function waitForRequestEnd() {
  await waitFor(() => expect(onLoadingChange).toHaveBeenLastCalledWith(false));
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
  expect(onLoadingChange).toHaveBeenLastCalledWith(true);
  dropFocus();
  await waitForRequestEnd();
}

/** The API says the wait in the header and the body. Without one, it is a proxy's answer. */
const rateLimited = (headers?: { "Retry-After": string }) => {
  const retryAfterSeconds = Number(headers?.["Retry-After"]);
  return Response.json(
    retryAfterSeconds > 0
      ? { code: "TOO_MANY_REQUESTS", message: "Slow down", retryAfterSeconds }
      : {},
    { status: 429, headers },
  );
};

it.each([
  ["Retry-After", { "Retry-After": "3599" }, "59:59"],
  ["no header", undefined, "0:30"],
  ["a zero Retry-After", { "Retry-After": "0" }, "0:30"],
  ["a negative Retry-After", { "Retry-After": "-5" }, "0:30"],
  ["an infinite Retry-After", { "Retry-After": "Infinity" }, "0:30"],
])("disables resend after a 429 with %s", async (_, headers, countdown) => {
  setup();
  await clickResend(rateLimited(headers));

  expect(resendButton()).toBeDisabled();
  expect(resendButton()).toHaveTextContent(`Resend code in ${countdown}`);

  // Names no wait, so it is still true when the countdown ends
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Too many requests. No new code was sent.",
  );
  expect(codeField()).toBeValid();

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
  setup();
  await clickResend(
    Response.json({ message: "Service unavailable" }, { status: 503 }),
  );

  expect(screen.getByRole("alert")).toHaveTextContent(
    "Couldn’t send the code. Please try again.",
  );
  expect(screen.getByRole("textbox")).toHaveValue("123456");
  expect(resendButton()).toBeEnabled();
});

it.each(["Verify code", "Resend code"])(
  "names a lost connection after %s",
  async (name) => {
    setup();
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    fireEvent.click(screen.getByRole("button", { name }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Network error. Please check your connection and try again.",
    );
    expect(codeField()).toHaveValue("123456");
  },
);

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

const refused = (code: string, status = 400) =>
  Response.json({ code, message: "Raw message" }, { status });

async function submitCode(response: Response, whileInFlight = dropFocus) {
  const { promise, resolve } = Promise.withResolvers<Response>();
  fetchMock.mockReturnValueOnce(promise);
  codeField().focus();
  fireEvent.click(screen.getByRole("button", { name: "Verify code" }));
  expect(codeField()).toBeDisabled();
  whileInFlight();
  resolve(response);
  await waitForRequestEnd();
}

it("explains a wrong code at the field, ready to be typed over", async () => {
  setup();
  expect(codeField()).toHaveAccessibleDescription(
    "The code lasts 5 minutes. No email? Check your spam folder.",
  );
  await submitCode(refused("INVALID_OTP"));

  expect(screen.getByRole("alert")).toHaveTextContent(/^That code didn’t work/);
  expect(codeField()).toBeInvalid();
  expect(codeField()).toHaveAccessibleDescription(/^That code didn’t work/);
  expect(codeField()).toHaveFocus();
  expect(codeField()).toHaveProperty("selectionStart", 0);
  expect(codeField()).toHaveProperty("selectionEnd", 6);

  typeCode("1");
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(codeField()).toHaveAttribute("aria-invalid", "false");
});

it.each([
  ["TOO_MANY_ATTEMPTS", 403, "Too many wrong codes."],
  ["OTP_EXPIRED", 400, "This code has expired."],
])("offers a new code in place after %s", async (code, status, message) => {
  // The wait after a send must not hold up a new code
  setup({ resendInSeconds: 20 });
  await submitCode(refused(code, status));

  expect(screen.getByRole("alert")).toHaveTextContent(message);
  expect(resendButton()).toBeEnabled();
  expect(resendButton()).toHaveFocus();
  // Another attempt could not succeed
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.queryByRole("button", { name: "Verify code" })).toBeNull();
  // A failed request does not make the old code good again
  await clickResend(new Response(null, { status: 503 }));
  expect(resendButton()).toHaveTextContent("Get a new code");

  await clickResend(Response.json({ success: true }));
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(resendButton()).toHaveTextContent("Resend code in 0:30");
  expect(codeField()).toHaveFocus();
});

// The API answers the third wrong guess like the first, and a resend in between
// does not give the guesses back.
it("offers a new code after the third wrong guess, also over a resend", async () => {
  setup();
  await submitCode(refused("INVALID_OTP"));
  typeCode("222222");
  await submitCode(refused("INVALID_OTP"));
  await clickResend(Response.json({ success: true }));
  typeCode("333333");
  await submitCode(refused("INVALID_OTP"));

  expect(screen.getByRole("alert")).toHaveTextContent("Too many wrong codes.");
  expect(resendButton()).toHaveTextContent(/^Get a new code/);
});

it("does not count the wrong guesses at an expired code against the next", async () => {
  setup();
  await submitCode(refused("INVALID_OTP"));
  typeCode("222222");
  await submitCode(refused("INVALID_OTP"));
  vi.setSystemTime(Date.now() + 300_000);
  await clickResend(Response.json({ success: true }));
  typeCode("333333");
  await submitCode(refused("INVALID_OTP"));

  expect(screen.getByRole("alert")).toHaveTextContent(/^That code didn’t work/);
});

it("keeps the wait the API asked for when the code expires meanwhile", async () => {
  setup();
  await clickResend(rateLimited({ "Retry-After": "600" }));
  typeCode("123456");
  await submitCode(refused("OTP_EXPIRED"));
  expect(resendButton()).toHaveTextContent("Get a new code in 10:00");
  expect(resendButton()).toBeDisabled();
});

it("keeps the focus in the form when no new code can be had yet", async () => {
  setup();
  await submitCode(refused("OTP_EXPIRED"));
  await clickResend(rateLimited({ "Retry-After": "600" }));

  expect(resendButton()).toHaveTextContent("Get a new code in 10:00");
  expect(screen.getByRole("alert")).toHaveFocus();
});

it.each([
  ["45", 300, "Too many requests. Try again in 1 minute."],
  ["240", 300, "Too many requests. Try again in 4 minutes."],
  // Without a usable header, nothing says that the code won't last
  [undefined, 10, "Too many attempts. Please try again later."],
  ["0", 10, "Too many attempts. Please try again later."],
  ["soon", 10, "Too many attempts. Please try again later."],
])(
  "says to try again after a 429 with Retry-After %s and %i seconds left",
  async (retryAfter, expiresInSeconds, message) => {
    const { onRequestChange } = setup({ expiresInSeconds });
    await submitCode(
      rateLimited(retryAfter ? { "Retry-After": retryAfter } : undefined),
    );

    expect(screen.getByRole("alert")).toHaveTextContent(message);
    expectEntryKept(onRequestChange);
  },
);

it.each([
  ["480", 300, 0, "8 minutes"],
  ["241", 300, 0, "5 minutes"], // Rounded up, when the code expires
  ["45", 30, 0, "1 minute"],
  ["480", 300, 1200, "20 minutes"], // Sending has a longer wait of its own
])(
  "says when to get a new code after a 429 with Retry-After %s, %i seconds left and a resend in %i",
  async (retryAfter, expiresInSeconds, resendInSeconds, wait) => {
    const { onRequestChange } = setup({ expiresInSeconds, resendInSeconds });
    await submitCode(rateLimited({ "Retry-After": retryAfter }));

    expect(screen.getByRole("alert")).toHaveTextContent(
      `This code will expire before you can try again. Request a new code in ${wait}.`,
    );
    expectEntryKept(onRequestChange);
  },
);

it("shows an error that is already there in the new language", async () => {
  setup();
  await submitCode(rateLimited({ "Retry-After": "241" }));

  const minutes = 0;
  const { id } =
    msg`This code will expire before you can try again. Request a new code in ${plural(minutes, { one: "# minute", other: "# minutes" })}.`;
  onTestFinished(() => act(() => i18n.activate("en")));
  act(() =>
    i18n.loadAndActivate({
      locale: "pl",
      messages: {
        [id]: "Poproś o nowy kod za {minutes, plural, one {# minutę} few {# minuty} many {# minut} other {# minuty}}.",
      },
    }),
  );

  expect(screen.getByRole("alert")).toHaveTextContent(
    "Poproś o nowy kod za 5 minut.",
  );
});

function expectEntryKept(onRequestChange: Mock) {
  expect(codeField()).toHaveValue("123456");
  expect(codeField()).toBeValid();
  expect(codeField()).toHaveFocus();
  // Neither counts as a guess nor delays a resend
  expect(onRequestChange).not.toHaveBeenCalled();
}

it("leaves focus the user moved during verification", async () => {
  setup();
  render(<button type="button">Elsewhere</button>);
  const elsewhere = screen.getByRole("button", { name: "Elsewhere" });
  await submitCode(refused("INVALID_OTP"), () => elsewhere.focus());

  expect(codeField()).toHaveValue("123456");
  expect(elsewhere).toHaveFocus();
});
