# Auth Form Specification

The login and signup pages share `AuthForm`, a three-step passwordless flow. They differ only in copy, the account-switch link, and passkey availability.

The form shows no terms-of-service notice. Either page can create an account, so a notice belongs on both – but the starter ships no legal pages to link to, and a link to a page that does not exist is worse on the account-creation path than no notice at all. Add both when you add the documents; the [security checklist](/security/checklist) carries it as a pre-launch item.

## Methods

| Method | Login | Signup | Availability |
| --- | --- | --- | --- |
| Email OTP | Yes | Yes | Always |
| Passkey | Yes | No | Existing accounts only |
| Google | Yes | Yes | Only when both server credentials are configured |

The API exposes `config.socialProviders`, derived from the same helper that configures Better Auth. The login and signup routes prefetch it before rendering the form, so the UI neither advertises a disabled provider nor keeps a duplicate client-side enablement flag.

## Steps

```text
method selection ── email chosen ──> email input ── code requested ──> OTP
       ^                                  ^                              │
       └──────────── back ────────────────┘──────────── back ────────────┘
```

The transition table in `use-auth-form.ts` permits only:

```ts
const VALID_TRANSITIONS = {
  method: ["email"],
  email: ["method", "otp"],
  otp: ["email"],
} as const;
```

Passkey completes outside this step sequence. A success guard runs the post-auth work once per form, because disabling is state-backed and two completions can land before React rerenders. Google leaves the page entirely; the login route resolves the session when the browser returns.

### Method selection

- Login shows configured social providers, email, and passkey.
- Signup shows configured social providers and email.
- While any child flow is active, all methods and navigation are disabled.
- Errors use the form's inline `role="alert"` region.

### Email input

- The field uses `type="email"`, `autocomplete="email"`, and autofocus.
- Submission trims and lowercases the address.
- Both login and signup request OTP type `"sign-in"`; Better Auth creates a user when the address is new.

### OTP

- Codes are six numeric digits, expire five minutes after the last send, and are invalidated after three failed attempts. A resend sends the same code again while it is valid.
- The field uses `autocomplete="one-time-code"`, `inputmode="numeric"`, and autofocus.
- Every failure stays on the step and is explained in the form's own words under the field. `TOO_MANY_ATTEMPTS`, `OTP_EXPIRED` and the third wrong guess leave only the explanation and **Get a new code**, without a wait unless the API asked for a longer one.
- The step says how long the code lasts and to check the spam folder.
- The step does not claim an email was sent: the API reports success even when delivery fails, or is skipped in local development.
- The resend button is disabled for 30 seconds after every send, the first included, and after a 429 for as long as the response asks, in `Retry-After` from the email limit or `X-Retry-After` from Better Auth's own limiter. The alert then names no wait, because the countdown shows it. This is interface feedback, not abuse protection; see [Rate Limiting](/auth/#rate-limiting) for the server side.
- Back, then the same address again while the code is valid, returns to the step without another email. Past the email limit, a request would leave the user unable to reach a code that still works.
- A reload returns to the step, because phones can discard the tab while the user is in the mail app. It does so while the code is valid, on the same page and with the same `returnTo`. `sessionStorage` holds the address, the deadlines and the number of wrong guesses, never the code. It is cleared when the code is accepted or refused for good, and on going back.

## Props and completion

```ts
interface AuthFormProps {
  mode?: "login" | "signup";
  onSuccess: () => Promise<void>;
  returnTo?: string;
}
```

The caller owns post-auth cache invalidation and navigation. `AuthForm` awaits `onSuccess` before clearing its busy state. `returnTo` must already be a safe path, as `returnToSearchSchema` returns it; the account-switch link passes it on, and OAuth embeds it in the callback URL so it survives the redirect round trip.

## Accessibility

- The active input receives focus on the email and OTP steps, and again after a resend or a rejected code, which is then selected, unless the user has moved it. Once the code no longer works, **Get a new code** receives it, or the explanation while that button counts down.
- Native forms support Enter submission.
- Busy states disable conflicting controls.
- The logo link has an accessible name while its image remains decorative. It is an `<a href="/">`, not a `<Link>`: `/` inside the SPA is the protected dashboard, so only a request reaching the edge router can answer with the marketing page.
- Errors are announced through `role="alert"`. The code field refers to its error and to the hint with `aria-describedby`, and is `aria-invalid` when the code was refused.

## File Map

| Concern                   | File                                            |
| ------------------------- | ----------------------------------------------- |
| Shared form and step UI   | `apps/app/components/auth/auth-form.tsx`        |
| OTP state machine         | `apps/app/components/auth/use-auth-form.ts`     |
| Code entry and resend     | `apps/app/components/auth/otp-verification.tsx` |
| Reload on the code step   | `apps/app/components/auth/code-request.ts`      |
| Passkey flow              | `apps/app/components/auth/passkey-login.tsx`    |
| Google redirect           | `apps/app/components/auth/google-login.tsx`     |
| Server capabilities query | `apps/api/routers/config.ts`                    |
| Client capabilities query | `apps/app/lib/queries/config.ts`                |
