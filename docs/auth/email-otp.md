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
  storeOTP: "encrypted",
}),
```

The two constants live in `packages/core`, because the code screen needs them too.

Codes are stored encrypted in the `verification` table. A resend sends the same code again, renews its 5 minutes and keeps the count of wrong guesses, so it does not cancel an email that is still on its way. After 3 wrong guesses or once it has expired, the next request issues a new code. [ADR-0010](../adr/0010-auth-email-limit.md) has the trade-offs, and why the codes are not hashed.

In staging and production, each lowercased address can request 5 codes per hour, a limit shared with password reset and verification links. Since each code allows 3 wrong guesses, limiting the requests also limits the guesses. Past the limit, the request fails with 429, `Retry-After` and a message saying how long to wait, and any outstanding code is left untouched. See [Rate Limiting](./index.md#rate-limiting).

> [!WARNING]
> **Unverified accounts lose their password**
>
> Proving control of the mailbox outranks anything set on an account that never confirmed its email. If someone signs up with a password, skips the verification email, then signs in with an OTP, Better Auth deletes that password and any linked social accounts, revokes existing sessions, and signs them in – they have to set a new password through reset. Verified accounts are untouched.

### Email Delivery

`sendOTPEmail()` in `apps/api/lib/email.ts` renders the HTML and plain-text versions with [React Email](https://react.email/) and sends them through [Resend](https://resend.com/).

In development, enter the code printed in the terminal. To receive it by email too, see [Local Delivery](../email.md#local-delivery).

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

The code step explains failures in its own words, in place:

| Error | Behavior |
| --- | --- |
| `INVALID_OTP` | Selects the code, to type over it |
| `TOO_MANY_ATTEMPTS`, or the third `INVALID_OTP` | Only offers a new code |
| `OTP_EXPIRED` | Only offers a new code |
| 429 on verify | Keeps the code and asks to wait |
| 429 on resend | Keeps the code, Resend counts down |
| 429 on the first send | Stays on the email step with the server's message, which names the wait |

Better Auth answers the third wrong guess with `INVALID_OTP`, like the first two, although the code no longer works. Only the next one gets `TOO_MANY_ATTEMPTS`, or a 429 from Better Auth's own limit per client. So the form counts the guesses itself. `INVALID_OTP` is also the answer when there is no code left to compare with.

The wait between sends, going back and reloads are described in the [auth form spec](../specs/auth-form.md#otp).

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

The `AuthForm` accepts a `mode` prop (`"login"` or `"signup"`). Both modes run the same OTP flow; the difference is headings, the account-switch link, and passkey availability – see the [auth form spec](../specs/auth-form.md).

> [!NOTE]
> The form offers passkeys only for login. They require an existing account with a registered passkey – see [Passkeys](./passkeys.md).
