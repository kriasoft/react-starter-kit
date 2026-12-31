# Forms & Validation

Forms use controlled React inputs with Zod for validation. There's no form library – the patterns are simple enough that a direct approach keeps things explicit.

## Basic Pattern

An application-owned form keeps input values in `useState` and calls a mutation hook from a query module. The parts that matter, from the form that [Add a Page](../recipes/new-page.md) builds in full:

```tsx
const { t } = useLingui();
const [name, setName] = useState("");
const nameId = useId();
const createProject = useCreateProject(useTenantScope());

<form
  onSubmit={(event) => {
    event.preventDefault();
    // Clearing the input belongs to this form, not to every caller of the hook,
    // so it rides on the call rather than the module's onSuccess.
    createProject.mutate({ name }, { onSuccess: () => setName("") });
  }}
>
  <Label htmlFor={nameId}>
    <Trans>Project name</Trans>
  </Label>
  <Input
    id={nameId}
    value={name}
    onChange={(event) => setName(event.target.value)}
    readOnly={createProject.isPending} // Or a success would clear what was typed since
  />
  {/* Disabled, it also stops a second submit with Enter */}
  <Button type="submit" disabled={createProject.isPending}>
    {createProject.isPending ? t`Creating...` : t`Create project`}
  </Button>
  {createProject.error && <p role="alert">{createProject.error.message}</p>}
</form>;
```

The failure arrives after submit, so `role="alert"` announces it – the same pattern as the create dialog in `apps/app/components/workspace/create-workspace-dialog.tsx`.

## Zod Schema Sharing

Zod schemas are defined on tRPC procedures and can be shared with the frontend for search param validation or client-side checks. The login route uses a Zod schema with `validateSearch` to sanitize the `returnTo` param at parse time – see [Routing > Search Params](./routing.md#search-params) for the full example.

## Auth Form

The auth form (`apps/app/components/auth/auth-form.tsx`) demonstrates a multi-step form pattern. It uses a state machine with three steps:

```
method → email → otp
  ↑        ↑       │
  └────────┘       │
           ←───────┘
```

The `useAuthForm` hook manages transitions between steps:

```tsx
const VALID_TRANSITIONS: Record<AuthStep, AuthStep[]> = {
  method: ["email"],
  email: ["method", "otp"],
  otp: ["email"],
};
```

Each step renders conditionally based on the current state:

```tsx
export function AuthForm({ mode = "login", onSuccess, returnTo }) {
  const { step, email, isDisabled, error /* actions */ } = useAuthForm({
    onSuccess,
    mode,
    returnTo,
  });

  const { i18n } = useLingui();

  return (
    <div className="flex flex-col gap-6 w-full">
      {/* The email step shows its error at the field */}
      {error && step !== "email" && (
        <div
          role="alert"
          className="text-center text-sm text-balance text-destructive"
        >
          {translate(i18n, error)}
        </div>
      )}

      {step === "method" && <MethodSelection /* ... */ />}
      {step === "email" && <EmailInput /* ... */ />}
      {step === "otp" && <OtpStep /* ... */ />}
    </div>
  );
}
```

Key design decisions in `useAuthForm`:

- **Counter-based pending ops** – handles overlapping child operations (e.g., a rapid double-click)
- **Reload** – returns to the code step while the code is valid (`otp-request.ts`)
- **Success guard** (`hasSucceededRef`) – prevents concurrent auth completion from multiple methods
- **Email normalization** – trims whitespace and lowercases before API calls
- **Error orthogonal to steps** – errors can occur at any step and are displayed at the form level, except that the email step shows them at its field, and the code step has its own

## Error Display

Errors have `role="alert"`, so that screen readers announce them:

```tsx
{
  error && (
    <div
      role="alert"
      className="text-center text-sm text-balance text-destructive"
    >
      {translate(i18n, error)}
    </div>
  );
}
```

`error` is a `UiMessage`: the app’s own words, which `translate()` puts in the current language, or the API’s, which stay as they are. See [Text & Languages](./i18n.md#messages-in-state-and-lookup-tables).

For mutation errors, check `mutation.error`:

```tsx
{
  mutation.error && (
    <div role="alert" className="text-sm text-destructive">
      {translate(i18n, getUiMessage(mutation.error))}
    </div>
  );
}
```

When the API refuses an input, tRPC's message is the list of issues as JSON. The browser's own checks, such as `required` and `maxLength`, prevent most of these. For the rest, such as `jane@example`, which `type="email"` accepts and `z.email()` does not, show the field's own error:

```tsx
import type { AppRouter } from "@repo/api";
import { isTRPCClientError } from "@trpc/client";

const fieldErrors: { email?: string[] } | undefined =
  isTRPCClientError<AppRouter>(mutation.error)
    ? mutation.error.data?.zodError?.fieldErrors
    : undefined;
const message = fieldErrors?.email?.[0] ?? mutation.error?.message;
```

An empty input is `""`, which an optional `z.email()` refuses too. Send `email || undefined`.

## Loading States

Coordinate disabled state across form elements to prevent double-submission:

```tsx
// useAuthForm folds its own request and every child's into one flag
const isDisabled = isLoading || pendingOps > 0;
```

Apply to all interactive elements:

```tsx
<Input disabled={isDisabled} />
<Button type="submit" disabled={isDisabled || !email.trim()}>
  <Trans>Continue with email</Trans>
</Button>
```

For mutations, use `isPending` from the mutation object:

```tsx
<Button type="submit" disabled={mutation.isPending}>
  {mutation.isPending ? t`Saving...` : t`Save`}
</Button>
```

## Post-Submission

After successful form submission, the caller handles cache invalidation and navigation – not the form itself:

```tsx
// apps/app/routes/(auth)/login.tsx
async function handleSuccess() {
  await revalidateSession(queryClient, router);
  if (router.state.location.pathname === "/login") {
    await router.navigate({ href: search.returnTo ?? "/" });
  }
}

<AuthForm mode="login" onSuccess={handleSuccess} returnTo={search.returnTo} />;
```

This keeps the form reusable – `AuthForm` backs both the login and signup pages because the caller controls what happens after success.
