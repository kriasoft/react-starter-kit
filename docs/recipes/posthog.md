# Measure Workspace Activation with PostHog

The starter collects no usage data. This recipe answers one question in your own [PostHog](https://posthog.com) project: do people who create a workspace go on to invite someone to it?

The app sends two events, `organization_created` and `member_invited`, and only for people who allow it. Each holds a user ID and an [organization](../adr/0032-workspace-in-the-ui.md) ID. There are no page views, autocapture or replay.

It needs no package. Even with capturing opted out by default, PostHog's browser SDK (`posthog-js` 1.469.0) contacts PostHog and stores an ID in the browser as soon as it starts. It also adds the page's address, which here contains organization slugs and invitation IDs. An event sent directly to the [capture API](https://posthog.com/docs/api/capture) has only the properties that you write. If you later need feature flags or replay, use the SDK instead, and review what it sends.

## 1. Connect your project

In the settings of your PostHog project, turn on [**Discard client IP data**](https://posthog.com/docs/privacy/data-storage#discarding-ip-addresses-at-project-level). The IP address reaches PostHog with every request, and this keeps it from being stored. Use a second project for development if your plan has [more than one](https://posthog.com/docs/settings/projects).

Add the project to `.env.local`. The token is public, as it ends up in the browser. The host is `https://eu.i.posthog.com` or `https://us.i.posthog.com`:

```bash
POSTHOG_PROJECT_TOKEN=phc_...
POSTHOG_HOST=https://eu.i.posthog.com
```

In `apps/app/vite.config.ts`, pass both to the app:

```diff
 const publicEnvVars = ["APP_NAME"];
+// Inlined too, but optional: without both, the app sends no analytics
+const analyticsEnvVars = ["POSTHOG_PROJECT_TOKEN", "POSTHOG_HOST"];
```

```diff
     process.env[`VITE_${key}`] = env[key];
   });
+  analyticsEnvVars.forEach((key) => {
+    process.env[`VITE_${key}`] = env[key] ?? "";
+  });
```

In `apps/app/vite-env.d.ts`, add their types:

```diff
   readonly VITE_APP_NAME: string;
+  readonly VITE_POSTHOG_PROJECT_TOKEN: string;
+  readonly VITE_POSTHOG_HOST: string;
```

The values are part of the build, so a Worker variable has no effect. For [CI](../deployment/ci-cd.md), add the production values as repository variables, and change the build step in `.github/workflows/ci.yml`. Staging then sends nothing:

```diff
       - run: bun --filter @repo/app build
+        env:
+          # Only for production. Empty turns analytics off
+          POSTHOG_PROJECT_TOKEN: ${{ inputs.deploy_production && vars.POSTHOG_PROJECT_TOKEN || '' }}
+          POSTHOG_HOST: ${{ vars.POSTHOG_HOST }}
```

> [!WARNING]
> A [deploy from your machine](../deployment/index.md) builds with `.env.local`. Set the token in the command that builds, where it wins: `POSTHOG_PROJECT_TOKEN=phc_... bun deploy:production --preflight`, or `POSTHOG_PROJECT_TOKEN= bun deploy:staging --preflight` to send nothing. `--skip-build` then deploys that build.

## 2. Add consent and capture

Create `apps/app/lib/analytics.ts`:

```ts
/**
 * @file Product analytics: two events, sent to PostHog for people who allow it.
 *
 * Plain requests, because PostHog's SDK contacts PostHog before consent, adds page
 * addresses, and keeps a current user of its own, apart from the session.
 */

import { useSyncExternalStore } from "react";

import type { TenantScope } from "./queries/session";

const token = import.meta.env.VITE_POSTHOG_PROJECT_TOKEN;
const host = import.meta.env.VITE_POSTHOG_HOST;

export const isAnalyticsConfigured = Boolean(token && host);

// By user, so that a choice does not pass to the next one to sign in here
const getKey = (userId: string) => `analytics-consent:${userId}`;

function hasConsent(userId: string): boolean {
  try {
    return localStorage.getItem(getKey(userId)) === "granted";
  } catch {
    return false; // Storage is blocked
  }
}

export function setAnalyticsConsent(userId: string, isGranted: boolean) {
  const key = getKey(userId);
  try {
    if (isGranted) localStorage.setItem(key, "granted");
    else localStorage.removeItem(key);
  } catch {
    // Not saved, so not granted
  }
  // The browser tells only the other tabs
  window.dispatchEvent(new StorageEvent("storage", { key }));
}

function subscribe(listener: () => void) {
  window.addEventListener("storage", listener);
  return () => window.removeEventListener("storage", listener);
}

export function useAnalyticsConsent(userId: string): boolean {
  return useSyncExternalStore(subscribe, () => hasConsent(userId));
}

/**
 * Takes IDs only, so that no name, email address or slug can slip in. The caller
 * names the user who acted, who may have signed out since. Never rejects: a failure
 * here must not look like a failure of what the user did.
 */
export async function capture(
  event: "organization_created" | "member_invited",
  { userId, organizationId }: TenantScope,
) {
  if (!isAnalyticsConfigured || !hasConsent(userId)) return;

  try {
    await fetch(`${host}/i/v0/e/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        api_key: token,
        event,
        distinct_id: userId,
        properties: { organization_id: organizationId, $geoip_disable: true },
      }),
      credentials: "omit",
      referrerPolicy: "no-referrer",
      keepalive: true, // Also if the page closes
    });
  } catch {
    // Offline or blocked by an extension. Losing an event is fine
  }
}
```

Consent belongs to one user in one browser, and is read again for each event. So withdrawing it stops all later events at once, in all tabs. Nothing waits in a queue, and there is no current user to reset on sign-out.

Create `apps/app/lib/analytics.test.ts`, which fails if someone adds a property:

```ts
import { beforeEach, expect, it, vi } from "vitest";

const fetchMock = vi.hoisted(() => {
  vi.stubEnv("VITE_POSTHOG_PROJECT_TOKEN", "phc_test");
  vi.stubEnv("VITE_POSTHOG_HOST", "https://posthog.test");
  return vi.fn<typeof fetch>();
});

import { capture, setAnalyticsConsent } from "./analytics";

const scope = { userId: "usr_1", organizationId: "org_1" };

beforeEach(() => {
  localStorage.clear();
  fetchMock.mockReset().mockResolvedValue(new Response());
  vi.stubGlobal("fetch", fetchMock);
});

it("sends nothing but the event and two IDs", () => {
  setAnalyticsConsent("usr_1", true);
  void capture("organization_created", scope);

  expect(fetchMock).toHaveBeenCalledOnce();
  const [url, init] = fetchMock.mock.calls[0]!;
  expect(url).toBe("https://posthog.test/i/v0/e/");
  expect(init).toMatchObject({
    credentials: "omit",
    referrerPolicy: "no-referrer",
  });
  expect(JSON.parse(String(init?.body))).toEqual({
    api_key: "phc_test",
    event: "organization_created",
    distinct_id: "usr_1",
    properties: { organization_id: "org_1", $geoip_disable: true },
  });
});

it("does not disturb the caller when the request fails", async () => {
  setAnalyticsConsent("usr_1", true);
  fetchMock.mockImplementation(() => {
    throw new TypeError("Blocked");
  });

  await expect(capture("member_invited", scope)).resolves.toBeUndefined();
});

it("sends nothing without the consent of the user who acted", () => {
  void capture("member_invited", scope);
  setAnalyticsConsent("usr_2", true);
  void capture("member_invited", scope);
  setAnalyticsConsent("usr_1", true);
  setAnalyticsConsent("usr_1", false);
  void capture("member_invited", scope);

  expect(fetchMock).not.toHaveBeenCalled();
});
```

## 3. Ask for consent

Create `apps/app/components/analytics-consent.tsx`. It shows nothing until PostHog is configured:

```tsx
import { Trans } from "@lingui/react/macro";
import { Card, CardContent, Checkbox, Label } from "@repo/ui";
import { useId } from "react";

import {
  isAnalyticsConfigured,
  setAnalyticsConsent,
  useAnalyticsConsent,
} from "#lib/analytics";

export function AnalyticsConsent({ userId }: { userId: string }) {
  const id = useId();
  const isGranted = useAnalyticsConsent(userId);
  if (!isAnalyticsConfigured) return null;

  return (
    <Card>
      <CardContent className="flex-row items-start gap-3">
        <Checkbox
          id={id}
          className="mt-0.5"
          checked={isGranted}
          onCheckedChange={(checked) =>
            setAnalyticsConsent(userId, checked === true)
          }
          aria-describedby={`${id}-description`}
        />
        <div className="grid gap-1.5">
          <Label htmlFor={id}>
            <Trans>Share usage data from this browser</Trans>
          </Label>
          <p id={`${id}-description`} className="text-sm text-muted-foreground">
            <Trans>
              Optional. Helps us see whether new workspaces become teams. When
              you create a workspace or invite someone, our analytics provider
              PostHog gets your user ID and the workspace’s ID, but no names or
              email addresses. You can change this in your account settings.
            </Trans>
          </p>
        </div>
      </CardContent>
    </Card>
  );
}
```

Most people create their first workspace during onboarding, so ask there. In `apps/app/routes/(setup)/onboarding.tsx`:

```diff
 import { DeleteAccountDialog } from "#components/account";
+import { AnalyticsConsent } from "#components/analytics-consent";
```

```diff
+      <AnalyticsConsent userId={user.id} />
+
       {form === "closed" ? (
```

To let people change their mind, add it to `apps/app/routes/(app)/settings/account.tsx` too:

```diff
 } from "#components/account";
+import { AnalyticsConsent } from "#components/analytics-consent";
```

```diff
           <ConnectedAppsCard user={session.user} />
+          <AnalyticsConsent userId={session.user.id} />
```

Run `bun i18n:extract`, which adds the new text to the [catalog](../frontend/i18n.md).

## 4. Capture the two events

Both go in the `onSuccess` of the mutation itself, which runs once for each success, whichever form started it, and not for a failure.

In `apps/app/lib/queries/organization.ts`, which serves onboarding and the **Create workspace** dialog:

```diff
+import { capture } from "../analytics";
 import { auth } from "../auth";
```

```diff
     onSuccess: async (created) => {
+      if (userId) {
+        void capture("organization_created", {
+          userId,
+          organizationId: created.id,
+        });
+      }
       previousRef.current = undefined;
```

In `apps/app/lib/queries/invitation.ts`, leave out resends, which use the same mutation:

```diff
+import { capture } from "../analytics";
 import { auth } from "../auth";
```

```diff
       if (error) throw error;
     },
+    onSuccess: (_, { resend }) => {
+      if (!resend) void capture("member_invited", { userId, organizationId });
+    },
     // The same as `useInvalidateMembership`, but waits only for the list, or the form
```

Both take the user and the organization that the request was for, not the ones on the page when the answer arrives.

## 5. Check it

Run `bun dev`, open your `APP_ORIGIN`, and filter the **Network** tab of DevTools by `i/v0/e`, with **Preserve log** on. Each event is one `POST`, next to its `OPTIONS` preflight. Its payload has the fields that the test in step 2 lists, and no others. In this order:

| Do this | Expect |
| --- | --- |
| Sign up, leave the box empty, and create a workspace | No request |
| Turn sharing on in **Settings → Account**, and create workspace A | One `organization_created`, with your user ID and A's ID |
| Invite your own address to A | An error in the form, and no request |
| Invite someone else to A | One `member_invited`, with the same two IDs |
| Resend that invitation | No request |
| Create workspace B, and invite someone to it | One of each event, with B's ID |
| Turn sharing off, and invite someone to your first workspace | No request |
| Turn sharing on, remove `POSTHOG_PROJECT_TOKEN`, restart, and create workspace C | The box is gone, and no request |
| Restore the token, restart, sign out, sign up with another address, and create a workspace | The box is empty, and no request |

Then look for the four events under **Activity** in PostHog, which shows that the token is right too.

## 6. Build the funnel

In PostHog, create a **Funnel** insight:

1. Add the steps `organization_created` and `member_invited`, in **Sequential** order.
2. Set **Aggregating by** to this [SQL expression](https://posthog.com/docs/sql/expressions):

   ```sql
   concat(distinct_id, ' ', properties.organization_id)
   ```

3. Set the **Conversion window limit** to the time you give people, such as 14 days. The [date range](https://posthog.com/docs/product-analytics/funnels#conversion-window-limit) applies to both steps, so end it 14 days after the last creation you want to judge, and filter the first step to the period you want.

It should show two conversions, for A and B. If this is also your production project, then delete your test person with its events, and remove the token from `.env.local`.

By default, a funnel counts people: someone who creates one organization, and invites a teammate only to another where they are an admin, would convert. The expression counts each pair of creator and organization instead, so a person who creates three counts three times.

The result is the share of recorded creations that a recorded invitation by the creator followed. People who did not consent are not in it. Someone who withdraws consent before inviting, or whose invitation an ad blocker or a lost response kept from being recorded, counts as not having invited. `member_invited` means that the invitation exists, not that the email arrived.

## Before you launch

- Describe this in your privacy policy, the IP address included, and have whoever is responsible for it check the text of the consent box.
- Update [Personal Data](../security/personal-data.md): PostHog receives both IDs, the IP address and the browser's usual headers when someone who allowed it creates an organization or invites a member. `analytics-consent:<user ID>` stays in `localStorage` after sign-out, and the sentence that there are no analytics is no longer true.
- When someone deletes their account, [delete the person in PostHog](https://posthog.com/docs/privacy/data-storage#data-deletion) by their user ID, with their events. The ID is gone from your database by then, so start from Better Auth's [`afterDelete`](../auth/index.md#deleting-an-account). Withdrawing consent deletes nothing that was sent.
- If you add a Content Security Policy to the app, allow your `POSTHOG_HOST` in `connect-src`.
