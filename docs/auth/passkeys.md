---
outline: [2, 3]
---

# Passkeys

Passkey authentication uses the [WebAuthn](https://webauthn.io/) standard to provide phishing-resistant sign-in with device biometrics or hardware security keys. The server stores a public key rather than a reusable password.

::: info

Passkeys are for **login only**. Users first create an account through email OTP or Google OAuth, then [add a passkey in Settings](#managing-passkeys). The sign-up form does not show the passkey option.

:::

## Server Configuration

The passkey plugin is configured in `apps/api/lib/auth.ts`:

```ts
passkey({
  rpID,         // Domain name (e.g., "example.com" or "localhost")
  rpName: env.APP_NAME,  // Human-readable name shown in browser prompts
  origin: env.APP_ORIGIN,
  authenticatorSelection: { residentKey: "required" },
}),
```

The `rpID` (Relying Party ID) is extracted from `APP_ORIGIN`:

```ts
const appUrl = new URL(env.APP_ORIGIN);
const rpID = appUrl.hostname;
```

This means passkeys are bound to the domain – a passkey registered on `example.com` won't work on `staging.example.com`. The `rpName` appears in the browser's passkey dialog (e.g., "Sign in to My App").

Login asks for no email, so it can only find a passkey that the authenticator stores itself. `residentKey: "required"` refuses the others, which could be added but never used.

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

`lastUsedAt`, `deviceName` and `platform` are extra columns for your own use. Nothing fills them yet.

## Client Component

`PasskeyLogin` in `apps/app/components/auth/passkey-login.tsx` implements explicit passkey sign-in. Conditional mediation is deliberately not enabled:

### Explicit Login

When the user clicks "Log in with passkey", the component checks for WebAuthn support and triggers the browser's credential picker:

```ts
const handlePasskeyLogin = async () => {
  if (!window.PublicKeyCredential) {
    onError(authConfig.errors.passkeyNotSupported);
    return;
  }

  const result = await auth.signIn.passkey();

  if (result.data) {
    onSuccess();
  } else if (result.error) {
    const errorCode = "code" in result.error ? result.error.code : undefined;
    if (errorCode === "AUTH_CANCELLED") {
      onError("Passkey authentication was cancelled.");
    } else {
      onError(result.error.message || authConfig.errors.genericError);
    }
  }
};
```

### Conditional Mediation

Passkey autofill needs a mounted input whose `autocomplete` ends in `webauthn`, and the auth form shows no input until the user has already picked the email method – so a conditional request would have nothing to attach to.

To add it, put a persistent email field on the first step, mark it `autoComplete="email webauthn"`, and call `auth.signIn.passkey({ autoFill: true })` once `PublicKeyCredential.isConditionalMediationAvailable()` resolves true.

WebAuthn behavior otherwise uses Better Auth's defaults; configure the plugin or client explicitly if your application needs different verification requirements.

## Managing Passkeys

`PasskeysCard` in `apps/app/components/account/account-cards.tsx` lists, adds and removes the user's passkeys in Settings, through `apps/app/lib/queries/passkey.ts`.

Better Auth allows adding a passkey only within a day of login (`session.freshAge`). After that, the card asks the user to log in again, which returns them to Settings.

## Error Handling

These are the errors of the login button.

| Error | Cause | Behavior |
| --- | --- | --- |
| `AUTH_CANCELLED` | User dismissed the WebAuthn prompt or it timed out | Shows cancellation message |
| `passkeyNotSupported` | `window.PublicKeyCredential` is undefined | Shows browser support message |
| Network error | Offline or DNS failure | Shows network error message |
| Server error | No passkey found, invalid credential | Shows server error message |

## Browser Support

Passkeys require WebAuthn support. The component checks `window.PublicKeyCredential` before authenticating. Unsupported browsers keep the email and configured social-provider paths available.
