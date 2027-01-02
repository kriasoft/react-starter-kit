# Add Password Sign-in

Sign-in is passwordless by default ([ADR-0023](../adr/0023-passwordless-by-default.md)). This recipe adds a password as a second way to log in, for a product whose users expect one.

People still sign up with an emailed code, so every address stays verified. They set a password in **Settings → Account**, with another code. Someone who forgets it logs in with a code and sets a new one, so there is no reset page and no reset link.

No migration is needed: Better Auth stores the hash in `account.password`, which the schema already has.

> [!NOTE]
> In an app that had password sign-in before, the old passwords of users with a verified address work again. To start clean, first delete the `account` rows whose `provider_id` is `credential`.

## 1. Turn it on in the API

In `apps/api/lib/auth.ts`, add the option next to `socialProviders`:

```ts
emailAndPassword: {
  enabled: true,
  // It would leave the address unverified. People sign up with a code.
  disableSignUp: true,
  // Refuses passwords from an earlier sign-up that never verified the address.
  requireEmailVerification: true,
},
```

In the same file, remove `"/email-otp/reset-password"` from `disabledPaths`. The other password paths stay blocked, because this recipe does not use them.

The code for it comes from the endpoint that sends sign-in codes, so the [limit per email address](../auth/index.md#rate-limiting) covers it, and `OTPEmail` has the text for it.

The test "refuses every password endpoint" in `apps/api/lib/auth.test.ts` now fails, as it should. Both endpoints still refuse its request, but with another status:

```diff
-      "/sign-in/email": 400,
+      "/sign-in/email": 401,
```

```diff
-      "/email-otp/reset-password": 404,
+      "/email-otp/reset-password": 400,
```

Add a test below it:

```ts
it("logs in with a password that was set with an emailed code", async () => {
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  const auth = createAuth(db, { ...env, RESEND_API_KEY: undefined });
  const post = (path: string, body: object) =>
    auth.handler(
      new Request(`${env.APP_ORIGIN}/api/auth${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
    );
  const email = "a@example.com";
  const password = "test-password";
  await post("/sign-in/email-otp", await getSignInBody(auth, email, "A"));

  const type = "forget-password";
  await post("/email-otp/send-verification-otp", { email, type });
  const otp = String(log.mock.calls[0]).slice(-6);
  await post("/email-otp/reset-password", { email, otp, password });

  expect((await post("/sign-in/email", { email, password })).status).toBe(200);
});
```

## 2. Log in with a password

Create `apps/app/components/auth/password-login.tsx`:

```tsx
import type { MessageDescriptor } from "@lingui/core";
import { Trans } from "@lingui/react/macro";
import { Button, Input, Label } from "@repo/ui";
import { type SubmitEvent, useId, useState } from "react";

import { auth } from "#lib/auth";
import { getUiMessage } from "#lib/error-messages";

interface PasswordLoginProps {
  onSuccess: () => void;
  onError: (error: MessageDescriptor | null) => void;
  onLoadingChange: (loading: boolean) => void;
  isDisabled: boolean;
}

export function PasswordLogin({
  onSuccess,
  onError,
  onLoadingChange,
  isDisabled,
}: PasswordLoginProps) {
  const id = useId();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  const logIn = async (event: SubmitEvent) => {
    event.preventDefault();
    onLoadingChange(true);
    try {
      const { data, error } = await auth.signIn.email({
        email: email.trim(),
        password,
      });
      if (data) onSuccess();
      else onError(getUiMessage(error));
    } catch (error) {
      onError(getUiMessage(error));
    } finally {
      onLoadingChange(false);
    }
  };

  return (
    <form onSubmit={logIn} className="flex flex-col gap-3">
      <Label htmlFor={`${id}-email`}>
        <Trans>Email address</Trans>
      </Label>
      <Input
        id={`${id}-email`}
        type="email"
        autoComplete="username"
        className="max-sm:h-11"
        value={email}
        onChange={(event) => setEmail(event.target.value)}
        disabled={isDisabled}
        required
      />
      <Label htmlFor={`${id}-password`}>
        <Trans>Password</Trans>
      </Label>
      <Input
        id={`${id}-password`}
        type="password"
        autoComplete="current-password"
        className="max-sm:h-11"
        value={password}
        onChange={(event) => setPassword(event.target.value)}
        disabled={isDisabled}
        required
      />
      <Button
        type="submit"
        variant="outline"
        className="w-full max-sm:h-11"
        disabled={isDisabled}
      >
        <Trans>Log in with password</Trans>
      </Button>
      <p className="text-center text-sm text-balance text-muted-foreground">
        <Trans>
          No password, or forgot it? Continue with email, then set one in
          Settings.
        </Trans>
      </p>
    </form>
  );
}
```

In `apps/app/components/auth/auth-form.tsx`, import it and show it below the passkey button, on login only:

```diff
             isDisabled={isDisabled}
           />
         )}
+        {!isSignup && (
+          <PasswordLogin
+            onSuccess={onSuccess}
+            onError={onError}
+            onLoadingChange={onLoadingChange}
+            isDisabled={isDisabled}
+          />
+        )}
       </div>
```

## 3. Set a password in Settings

Create `apps/app/components/account/password-card.tsx`:

```tsx
import { Trans, useLingui } from "@lingui/react/macro";
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Label,
} from "@repo/ui";
import { useMutation } from "@tanstack/react-query";
import { useId, useState } from "react";

import { auth, type User } from "#lib/auth";
import { getUiMessage } from "#lib/error-messages";
import { forUser } from "#lib/for-user";

/** Better Auth answers a refusal with `error`; a mutation needs it thrown. */
function check({ error }: { error: { message?: string } | null }) {
  if (error) throw Object.assign(new Error(error.message), error);
}

export function PasswordCard({ user }: { user: User }) {
  const { t } = useLingui();
  const { email } = user;
  const fetchOptions = { headers: forUser(user.id) };
  const id = useId();
  // Not `send.isSuccess`: a failed resend leaves the earlier code valid
  const [isCodeSent, setIsCodeSent] = useState(false);
  const [otp, setOtp] = useState("");
  const [password, setPassword] = useState("");
  const send = useMutation({
    mutationFn: async () =>
      check(
        await auth.emailOtp.sendVerificationOtp({
          email,
          type: "forget-password",
          fetchOptions,
        }),
      ),
    onSuccess: () => setIsCodeSent(true),
  });
  const save = useMutation({
    mutationFn: async () =>
      check(
        await auth.emailOtp.resetPassword({
          email,
          otp,
          password,
          fetchOptions,
        }),
      ),
    onSuccess: () => {
      setOtp("");
      setPassword("");
      setIsCodeSent(false);
    },
  });
  const isPending = send.isPending || save.isPending;
  const error = save.error ?? send.error;

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>
            <Trans>Password</Trans>
          </h2>
        </CardTitle>
        <CardDescription>
          <Trans>
            Set or change the password you can log in with. We email you a code
            to confirm it is you.
          </Trans>
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {isCodeSent && (
          <form
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              send.reset();
              save.mutate();
            }}
          >
            {/* Tells password managers whose password this is */}
            <input
              type="email"
              autoComplete="username"
              value={email}
              readOnly
              hidden
            />
            <Label htmlFor={`${id}-otp`}>
              <Trans>6-digit code</Trans>
            </Label>
            <Input
              id={`${id}-otp`}
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              value={otp}
              onChange={(event) =>
                setOtp(event.target.value.replace(/\D/g, "").slice(0, 6))
              }
              disabled={isPending}
              required
            />
            <Label htmlFor={`${id}-password`}>
              <Trans>New password</Trans>
            </Label>
            <Input
              id={`${id}-password`}
              type="password"
              autoComplete="new-password"
              // Better Auth's defaults
              minLength={8}
              maxLength={128}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              disabled={isPending}
              required
            />
            <Button type="submit" className="self-start" disabled={isPending}>
              <Trans>Save password</Trans>
            </Button>
          </form>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {t(getUiMessage(error))}
          </p>
        )}
        <output className="text-sm text-muted-foreground">
          {save.isSuccess && t`Password saved.`}
        </output>
        <Button
          variant="outline"
          className="self-start"
          disabled={isPending}
          onClick={() => {
            save.reset();
            send.mutate();
          }}
        >
          {isCodeSent ? t`Resend code` : t`Email me a code`}
        </Button>
      </CardContent>
    </Card>
  );
}
```

Export it from `apps/app/components/account/index.ts`, and show it in `apps/app/routes/(app)/settings/account.tsx`:

```diff
   DeleteAccountCard,
   PasskeysCard,
+  PasswordCard,
   ProfileCard,
   SessionsCard,
 } from "#components/account";
```

```diff
           <PasskeysCard user={session.user} />
+          <PasswordCard user={session.user} />
           <SessionsCard user={session.user} />
```

A new password does not sign out other sessions. People can do that on the same page.

## 4. Word the errors

The app [never shows the server's text](../frontend/i18n.md#errors-from-the-server), so without these a wrong password says only “Something went wrong”. Add them to `providerMessages` in `apps/app/lib/error-messages.ts`:

```ts
INVALID_EMAIL_OR_PASSWORD: msg`Wrong email or password.`,
// The right password, from before this recipe. The code verifies the address, and
// Better Auth then deletes that password.
EMAIL_NOT_VERIFIED: msg`Your email address is not verified. Continue with email, then set a new password in Settings.`,
INVALID_OTP: msg`That code didn’t work. Check the latest email or resend the code.`,
OTP_EXPIRED: msg`This code has expired. Resend the code.`,
TOO_MANY_ATTEMPTS: msg`Too many wrong codes. Resend the code.`,
```

Run `bun i18n:extract`, which adds the new text to the [catalog](../frontend/i18n.md).

## Before you launch

- **Decide how to stop password guessing from many addresses.** The API [limits sign-in per client](../auth/index.md#rate-limiting), passwords included. But unlike codes, passwords can be guessed without sending an email, so the limit per email address does not help.
- **Check your Workers plan.** Hashing a password takes about 60 ms of CPU, more than the 10 ms per request of the Free plan.
- Update [Accounts & Sign-in](../features/accounts.md) and [ADR-0023](../adr/0023-passwordless-by-default.md).

## Reference

- [Better Auth: Email & Password](https://www.better-auth.com/docs/authentication/email-password)
- [Better Auth: Reset password with OTP](https://www.better-auth.com/docs/plugins/email-otp#reset-password-with-otp)
- [Auth form spec](../specs/auth-form.md)
