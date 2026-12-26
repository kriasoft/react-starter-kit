---
outline: [2, 3]
---

# Email & OTP

The primary sign-in method is passwordless email OTP. Users enter their email, receive a 6-digit code, and enter it to authenticate. The same flow handles both login and signup – if the email doesn't exist, Better Auth creates the user automatically.

## Server Configuration

The `emailOTP` plugin is configured in `apps/api/lib/auth.ts`:

```ts
emailOTP({
  async sendVerificationOTP({ email, otp, type }) {
    await sendOTPEmail(env, { email, otp, type });
  },
  otpLength: 6,
  expiresIn: EMAIL_OTP_EXPIRES_IN_SECONDS, // 5 minutes
  allowedAttempts: EMAIL_OTP_ALLOWED_ATTEMPTS, // 3 wrong guesses
  resendStrategy: "reuse",
}),
```

The two constants live in `packages/core`, because the emails and the code screen state them too.

Codes are stored in the `verification` table. A resend sends the same code again, renews its 5 minutes and keeps the count of wrong guesses, so it does not cancel an email that is still on its way. After 3 wrong guesses or once it has expired, the next request issues a new code. Reuse needs a `storeOTP` that can be read back, so not `"hashed"`.

In staging and production, each lowercased address can request 5 codes per hour, a limit shared with password reset and verification links. Since each code allows 3 wrong guesses, limiting the requests also limits the guesses. Past the limit, the request fails with 429, `Retry-After` and a message saying how long to wait, and any outstanding code is left untouched. See [Rate Limiting](./#rate-limiting).

::: warning Unverified accounts lose their password

Proving control of the mailbox outranks anything set on an account that never confirmed its email. If someone signs up with a password, skips the verification email, then signs in with an OTP, Better Auth deletes that password and any linked social accounts, revokes existing sessions, and signs them in – they have to set a new password through reset. Verified accounts are untouched.

:::

### Email Delivery

`sendOTPEmail()` in `apps/api/lib/email.ts` renders the HTML and plain-text versions with [React Email](https://react.email/) and sends them through [Resend](https://resend.com/).

In development, enter the code printed in the terminal. To receive it by email too, see [Local Delivery](/email#local-delivery).

## Client Flow

The auth form implements a 3-step state machine:

```
method → email → otp
```

Each step is a separate UI component orchestrated by `AuthForm`:

| Step | Component | What Happens |
| --- | --- | --- |
| `method` | `MethodSelection` | User picks email, passkey, or an enabled social provider |
| `email` | `EmailInput` | User enters email and requests a code |
| `otp` | `OtpVerification` | User enters 6-digit code to complete sign-in |

### State Machine

The state transitions are defined in `apps/app/components/auth/use-auth-form.ts`:

```ts
const VALID_TRANSITIONS: Record<AuthStep, AuthStep[]> = {
  method: ["email"],
  email: ["method", "otp"],
  otp: ["email"],
};
```

Invalid step jumps are ignored, keeping navigation within the declared state machine. Passkey completes outside that sequence, so a separate success guard runs the post-auth work once per form – disabling is state-backed, and two completions can land before React rerenders. Google leaves the page entirely and resolves on return.

### Sending the OTP

When the user submits their email, the `sendOtp` function normalizes the input and calls the Better Auth client:

```ts
// "sign-in" type handles both login and signup
const result = await auth.emailOtp.sendVerificationOtp({
  email: normalizedEmail,
  type: "sign-in",
});
```

The `sign-in` type is used for both login and signup flows. Better Auth creates the user if the email is new.

### Verifying the Code

The `OtpVerification` component handles code entry and verification:

```ts
const result = await auth.signIn.emailOtp({ email, otp });
```

The input keeps only the first 6 digits, so a pasted `123 456` works. `inputMode="numeric"` and `autoComplete="one-time-code"` bring up the mobile number pad and code autofill.

## Error Handling

The code step explains every failure in its own words, under the field. Past the [email limit](./#rate-limiting), a request for a code returns 429:

| Error | User message | Behavior |
| --- | --- | --- |
| `INVALID_OTP` | "That code didn’t work. Check the latest email or resend the code." | Selects the code, to type over it |
| `TOO_MANY_ATTEMPTS`, or the third `INVALID_OTP` | "Too many wrong codes. Get a new code to continue." | Offers a new code, without the 30-second wait |
| `OTP_EXPIRED` | "This code has expired. Get a new code to continue." | Offers a new code, without the 30-second wait |
| 429 on verify | "Too many attempts. Wait a minute, then try again." | Keeps the code |
| 429 on resend | "Too many requests. No new code was sent." | Keeps the code, Resend counts down |
| 429 on send | Server message, e.g. "Too many email requests. Try again in 12 minutes." | Stays on the email step |

Better Auth answers the third wrong guess with `INVALID_OTP`, like the first two, although the code no longer works. Only the next try says `TOO_MANY_ATTEMPTS`, and Better Auth's own limit of 3 checks per minute and client usually refuses that one with a 429. So the form counts the guesses itself. `INVALID_OTP` is also the answer when there is no code left to compare with.

### Resend Cooldown

After every send, the first included, the button is disabled for 30 seconds and shows a countdown. After a 429, it waits as long as the response asks, in `Retry-After` from the [email limit](./#rate-limiting) or `X-Retry-After` from Better Auth's own limiter. The form then keeps the typed code, because a 429 does not invalidate the previous one. Going back and continuing with the same address returns to the code step without another email while the code is valid, because a request past the limit would leave the user on the email step.

### Reloads

Phones can discard the tab while the user is in the mail app. `code-request.ts` therefore keeps the address, the two deadlines and the number of wrong guesses in `sessionStorage`, never the code, and a reload returns to the code step with its countdown. The entry counts only for the same page (login or signup, and `returnTo`) and until the code expires. It is deleted when the code is accepted or refused for good, and when the user goes back.

## Component Architecture

```
AuthForm
├── MethodSelection          Step 1: choose sign-in method
│   ├── GoogleLogin          OAuth redirect (when configured)
│   ├── "Continue with email" button
│   └── PasskeyLogin         WebAuthn (login only)
├── EmailInput               Step 2: enter email, send OTP
└── OtpStep                  Step 3: wraps OTP UI with back link (internal to AuthForm)
    └── OtpVerification      Code entry and verification
```

The `AuthForm` accepts a `mode` prop (`"login"` or `"signup"`). Both modes run the same OTP flow; the difference is headings, the account-switch link, and passkey availability – see the [auth form spec](/specs/auth-form).

::: info

The form offers passkeys only for login. They require an existing account with a registered passkey – see [Passkeys](./passkeys).

:::
