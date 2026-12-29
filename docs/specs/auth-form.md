# Auth Form Specification

The login and signup pages share `AuthForm`, a three-step passwordless flow. They differ only in copy, the account-switch link, and passkey availability.

The form shows no terms-of-service notice. Either page can create an account, so a notice belongs on both – but the starter ships no legal pages to link to, and a link to a page that does not exist is worse on the account-creation path than no notice at all. Add both when you add the documents; the [security checklist](../security/checklist.md) carries it as a pre-launch item.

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
- Every failure stays on the step and is explained there. `TOO_MANY_ATTEMPTS`, `OTP_EXPIRED` and the third wrong guess leave only the explanation and **Get a new code**, without a wait unless the API asked for a longer one.
- After a 429 on checking, the code stays and the alert names the wait. If the code expires by then, it says when to request a new one instead, because waiting would lead to another failure.
- The step says how long the code lasts and to check the spam folder.
- The step does not claim an email was sent: the API reports success even when delivery fails, or is skipped in local development.
- The resend button is disabled for 30 seconds after every send, the first included, and after a 429 for as long as the response asks. The alert then names no wait, because the countdown shows it. This is interface feedback, not abuse protection; see [Rate Limiting](../auth/index.md#rate-limiting) for the server side.
- Back, then the same address again while the code is valid, returns to the step without another email. A request past the email limit would bar the way to a code that still works.
- A reload returns to the step while the code is valid, on the same page and with the same `returnTo`, because phones can discard the tab while the user is in the mail app. `sessionStorage` holds the address, the deadlines and the number of wrong guesses, never the code. It is cleared when the code is accepted or refused for good, and on going back.

## Props and completion

```ts
interface AuthFormProps {
  mode?: "login" | "signup";
  onSuccess: () => Promise<void>;
  returnTo?: string;
}
```

The caller owns post-auth cache invalidation and navigation. `AuthForm` awaits `onSuccess` before clearing its busy state. If it fails, the form says that the user is signed in and has to reload, because a used code cannot be entered again. `returnTo` must already be a safe path, as `returnToSearchSchema` returns it; the account-switch link passes it on, and OAuth embeds it in the callback URL so it survives the redirect round trip.

## Accessibility

- The email and OTP steps focus their input, and focus it again after a request, unless the user has moved the focus. A refused code is then selected, so that typing replaces it. Once the code no longer works, **Get a new code** receives the focus, or the explanation while that button counts down.
- Native forms support Enter submission.
- Busy states disable conflicting controls.
- The logo link has an accessible name while its image remains decorative. It is an `<a href="/">`, not a `<Link>`: `/` inside the SPA is a protected route, so only a request reaching the edge router can answer with the marketing page.
- Errors are announced through `role="alert"`. The code field refers to its error and to the hint with `aria-describedby`, and is `aria-invalid` when the code was refused.

## File Map

| Concern                   | File                                            |
| ------------------------- | ----------------------------------------------- |
| Shared form and step UI   | `apps/app/components/auth/auth-form.tsx`        |
| OTP state machine         | `apps/app/components/auth/use-auth-form.ts`     |
| Code entry and resend     | `apps/app/components/auth/otp-verification.tsx` |
| Reload on the code step   | `apps/app/components/auth/otp-request.ts`       |
| Passkey flow              | `apps/app/components/auth/passkey-login.tsx`    |
| Google redirect           | `apps/app/components/auth/google-login.tsx`     |
| Server capabilities query | `apps/api/routers/config.ts`                    |
| Client capabilities query | `apps/app/lib/queries/config.ts`                |
