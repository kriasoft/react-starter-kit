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
  expiresIn: 300,      // 5 minutes
  allowedAttempts: 3,   // max wrong guesses before code is invalidated
}),
```

OTP codes are stored in the `verification` table and automatically expire. After 3 failed attempts, the code is invalidated and the user must request a new one.

In staging and production, each lowercased address can request 5 codes per hour, a limit shared with password reset and verification links. Since each code allows 3 wrong guesses, limiting new codes also limits new guesses. Past the limit, the request fails with 429, `Retry-After` and a message saying how long to wait, and any outstanding code is left untouched. See [Rate Limiting](./index.md#rate-limiting).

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

Verification errors carry codes the form maps to messages; a send past the [email limit](./index.md#rate-limiting) returns 429:

| Error Code | User Message | Behavior |
| --- | --- | --- |
| `TOO_MANY_ATTEMPTS` | "Too many failed attempts. Please request a new code." | Returns to email step |
| `OTP_EXPIRED` | "Code has expired. Please request a new one." | Returns to email step |
| `INVALID_OTP` | Server message or "Invalid verification code" fallback | Stays on OTP step (can retry) |
| 429 on send | Server message, e.g. "Too many email requests. Try again in 12 minutes." | Stays on email step |
| 429 on resend | "Too many requests. No new code was sent." | Stays on OTP step, Resend counts down |

When `TOO_MANY_ATTEMPTS` or `OTP_EXPIRED` occurs, the form automatically returns to the email step so the user can request a fresh code.

### Resend Cooldown

After a successful resend, the button is disabled for 30 seconds and shows a countdown. After a 429, it waits as long as the response asks, in `Retry-After` from the [email limit](./index.md#rate-limiting) or `X-Retry-After` from Better Auth's own limiter. The form then keeps the typed code, because a 429 does not invalidate the previous one.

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
