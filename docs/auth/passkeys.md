# Passkeys

Passkey authentication uses the [WebAuthn](https://webauthn.io/) standard to provide phishing-resistant sign-in with device biometrics or hardware security keys. The server stores a public key rather than a reusable password.

> [!NOTE]
> Passkeys sign in on the login page only; the sign-up form does not offer one. A user first creates an account through email OTP or Google OAuth, then [adds a passkey in Settings](#managing-passkeys).

## Server Configuration

The passkey plugin is configured in `apps/api/lib/auth.ts`:

```ts
passkey({
  rpID,         // Domain name (e.g., "example.com" or "localhost")
  rpName: env.APP_NAME,  // Human-readable name shown in browser prompts
  origin: env.APP_ORIGIN,
  authenticatorSelection: { residentKey: "required" },
  registration: {
    afterVerification: ({ context }) => (context ? { name: context } : undefined),
  },
}),
```

The `rpID` (Relying Party ID) is extracted from `APP_ORIGIN`:

```ts
const appUrl = new URL(env.APP_ORIGIN);
const rpID = appUrl.hostname;
```

This means passkeys are bound to the domain – a passkey registered on `example.com` won't work on `staging.example.com`. The `rpName` appears in the browser's passkey dialog (e.g., "Sign in to My App").

Login asks for no email, so it can only use a passkey the authenticator stores itself. `residentKey: "required"` refuses the rest, which login could never use.

### Database Table

Passkey credentials are stored in `packages/db/schema/passkey.ts`:

| Column         | Description                                     |
| -------------- | ----------------------------------------------- |
| `name`         | Label the user gave it in Settings, if any      |
| `publicKey`    | WebAuthn public key                             |
| `credentialID` | Unique credential identifier                    |
| `counter`      | Signature counter (replay protection)           |
| `deviceType`   | `"singleDevice"` or `"multiDevice"`             |
| `backedUp`     | Whether the credential is synced across devices |
| `transports`   | Communication methods (USB, BLE, NFC, internal) |

`lastUsedAt`, `deviceName` and `platform` are in the schema, but neither the plugin nor the app writes them.

## Client Component

`PasskeyLogin` in `apps/app/components/auth/passkey-login.tsx` implements explicit passkey sign-in: clicking "Log in with passkey" checks for WebAuthn support, then opens the browser's credential picker. Errors map to messages in [Error Handling](#error-handling). Conditional mediation is not enabled, see below.

### Conditional Mediation

Passkey autofill needs a mounted input whose `autocomplete` ends in `webauthn`, and the auth form shows no input until the user has already picked the email method – so a conditional request would have nothing to attach to.

To add it, put a persistent email field on the first step, mark it `autoComplete="email webauthn"`, and call `auth.signIn.passkey({ autoFill: true })` once `PublicKeyCredential.isConditionalMediationAvailable()` resolves true.

## Managing Passkeys

`PasskeysCard` in `apps/app/components/account/passkeys-card.tsx` lists, adds and removes the user's passkeys in Settings, through `apps/app/lib/queries/passkey.ts`.

The optional name is sent as the plugin's `context`, and `registration.afterVerification` in `apps/api/lib/auth.ts` stores it. Sent as `name`, it would also become the account name that the browser shows at login.

Better Auth allows adding a passkey only within `session.freshAge`, a day by default. After that, the card asks the user to log in again, which returns them to Settings.

## Error Handling

These are the errors of the login button.

| Error | Cause | Behavior |
| --- | --- | --- |
| `ERROR_CEREMONY_ABORTED`, `ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY` | User dismissed the WebAuthn prompt, or it timed out | Shows cancellation message |
| `AUTH_CANCELLED`, other `ERROR_*` codes (e.g. `ERROR_INVALID_RP_ID`) | Unspecified failure, such as a connection lost after the prompt, or an authenticator or configuration fault | Asks to try again, and logs the error in the console |
| No passkey support | `window.PublicKeyCredential` is undefined | Shows browser support message |
| Network error | Offline or DNS failure before the prompt | Shows network error message |
| Server error | No passkey found, invalid credential | Says what went wrong, or asks to try again |

## Browser Support

Passkeys require WebAuthn support. The component checks `window.PublicKeyCredential` before authenticating. Unsupported browsers keep the email and configured social-provider paths available.
