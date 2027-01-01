# Measure Workspace Activation with PostHog

The starter collects no usage data. This recipe answers one question in your own [PostHog](https://posthog.com) project: do people who create a workspace go on to invite someone to it?

This is a minimal integration that asks for consent first. The app sends two events, `organization_created` and `member_invited`, and only for people who allow it. Each holds a user ID and an [organization](../adr/0032-workspace-in-the-ui.md) ID. There are no page views, autocapture or replay. You can [add more events](#7-add-more-events) later.

The funnel shows a trend among the people who opt in. For the rate across all organizations, [query your database](#compare-with-your-database), which needs no PostHog.

The recipe needs no package. A request to PostHog's [capture API](https://posthog.com/docs/api/capture-v1) has only the properties that you write. PostHog's browser SDK adds the page's address, which here contains organization slugs and invitation IDs, and contacts PostHog as soon as it starts, so it would have to wait for consent.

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
 * Plain requests, because PostHog's SDK would have to be kept from starting before
 * consent, from adding page addresses, and in step with who is signed in.
 */

import { useSyncExternalStore } from "react";

import type { TenantScope } from "./queries/session";

const token = import.meta.env.VITE_POSTHOG_PROJECT_TOKEN;
const host = import.meta.env.VITE_POSTHOG_HOST;

export const isAnalyticsConfigured = Boolean(token && host);

// What people agreed to. Change it when you send more, or to someone else, than the
// consent box said.
const CONSENT_VERSION = "v1";

// By user, so that a choice does not pass to the next one to sign in here
const getKey = (userId: string) => `analytics-consent:${userId}`;

/** Users whose last choice the browser did not save. This tab sends nothing for them. */
const unsavedChoices = new Set<string>();

function getConsent(userId: string): "granted" | "none" | "unsaved" {
  if (unsavedChoices.has(userId)) return "unsaved";
  try {
    const version = localStorage.getItem(getKey(userId));
    return version === CONSENT_VERSION ? "granted" : "none";
  } catch {
    return "none"; // Storage is blocked
  }
}

export function setAnalyticsConsent(userId: string, isGranted: boolean) {
  const key = getKey(userId);
  try {
    if (isGranted) localStorage.setItem(key, CONSENT_VERSION);
    else localStorage.removeItem(key);
    unsavedChoices.delete(userId);
  } catch {
    unsavedChoices.add(userId);
  }
  // The browser tells only the other tabs
  window.dispatchEvent(new StorageEvent("storage", { key }));
}

function subscribe(listener: () => void) {
  window.addEventListener("storage", listener);
  return () => window.removeEventListener("storage", listener);
}

export function useAnalyticsConsent(userId: string) {
  return useSyncExternalStore(subscribe, () => getConsent(userId));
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
  if (!isAnalyticsConfigured || getConsent(userId) !== "granted") return;

  try {
    const now = new Date().toISOString();
    await fetch(`${host}/i/v1/analytics/events`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "PostHog-Sdk-Info": "app/1", // Required. Any name and version
        "PostHog-Request-Id": crypto.randomUUID(),
        "PostHog-Attempt": "1",
        // Compared with PostHog's own clock, to correct the event's timestamp
        "PostHog-Request-Timestamp": now,
      },
      body: JSON.stringify({
        created_at: now,
        batch: [
          {
            event,
            uuid: crypto.randomUUID(),
            distinct_id: userId,
            timestamp: now,
            properties: {
              organization_id: organizationId,
              $geoip_disable: true,
            },
          },
        ],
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

Consent belongs to one user in one browser, and is read again for each event. So withdrawing it stops all later events at once, in all tabs. If the browser fails to save that, only this tab stops, until it reloads, and the consent box says so. Nothing waits in a queue, and there is no current user to reset on sign-out.

`CONSENT_VERSION` stands for what people agreed to. Raise it when you add an event, a property, a purpose or a recipient. The box is then empty for everyone, and nothing is sent until they check it again. After onboarding, they find it only in the account settings.

Create `apps/app/lib/analytics.test.ts`, which fails if someone adds a property:

```ts
import { afterEach, beforeEach, expect, it, vi } from "vitest";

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

afterEach(() => vi.restoreAllMocks());

it("sends nothing but the event and two IDs", () => {
  setAnalyticsConsent("usr_1", true);
  void capture("organization_created", scope);

  expect(fetchMock).toHaveBeenCalledOnce();
  const [url, init] = fetchMock.mock.calls[0]!;
  expect(url).toBe("https://posthog.test/i/v1/analytics/events");
  expect(init).toMatchObject({
    headers: { Authorization: "Bearer phc_test" },
    credentials: "omit",
    referrerPolicy: "no-referrer",
  });
  expect(JSON.parse(String(init?.body))).toEqual({
    created_at: expect.any(String),
    batch: [
      {
        event: "organization_created",
        uuid: expect.any(String),
        distinct_id: "usr_1",
        timestamp: expect.any(String),
        properties: { organization_id: "org_1", $geoip_disable: true },
      },
    ],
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

it("stops sending even if the browser does not save a withdrawal", () => {
  setAnalyticsConsent("usr_1", true);
  vi.spyOn(localStorage, "removeItem").mockImplementationOnce(() => {
    throw new DOMException("Denied", "SecurityError");
  });

  setAnalyticsConsent("usr_1", false);
  void capture("member_invited", scope);
  expect(fetchMock).not.toHaveBeenCalled();

  setAnalyticsConsent("usr_1", true);
  void capture("member_invited", scope);
  expect(fetchMock).toHaveBeenCalledOnce();
});
```

## 3. Ask for consent

Create `apps/app/components/analytics-consent.tsx`. It shows nothing until PostHog is configured. The starter has no `/privacy` page, so [publish one](../security/checklist.md#privacy-policy) or change the link:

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
  const consent = useAnalyticsConsent(userId);
  if (!isAnalyticsConfigured) return null;

  return (
    <Card>
      <CardContent className="flex-row items-start gap-3">
        <Checkbox
          id={id}
          className="mt-0.5"
          checked={consent === "granted"}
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
              email addresses. You can change this in your account settings.{" "}
              <a href="/privacy" target="_blank" className="underline">
                Privacy policy
              </a>
            </Trans>
          </p>
          {consent === "unsaved" && (
            <p role="alert" className="text-sm text-destructive">
              <Trans>
                Your browser couldn’t save this choice. Sharing is off in this
                tab, but if it was on before, it can still be on in other tabs
                and after a reload. To turn it off for good, clear this site’s
                data in your browser.
              </Trans>
            </p>
          )}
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

Both go at the end of the `mutationFn`, which gets there once for each success, whichever form started it. There, the IDs are always those of the request. An `onSuccess` can be replaced by a later render while the request is on its way.

In `apps/app/lib/queries/organization.ts`, which serves onboarding and the **Create workspace** dialog:

```diff
+import { capture } from "../analytics";
 import { auth } from "../auth";
```

```diff
-    mutationFn: (input: CreateOrganizationInput) => {
+    mutationFn: async (input: CreateOrganizationInput) => {
```

```diff
-      return createOrganization(userId, input, previousRef.current.ids);
+      const created = await createOrganization(
+        userId,
+        input,
+        previousRef.current.ids,
+      );
+      if (userId) {
+        void capture("organization_created", {
+          userId,
+          organizationId: created.id,
+        });
+      }
+      return created;
```

In `apps/app/lib/queries/invitation.ts`, leave out resends, which use the same mutation:

```diff
+import { capture } from "../analytics";
 import { auth } from "../auth";
```

```diff
         organizationId,
         fetchOptions: { headers: forUser(userId) },
       });
       if (error) throw error;
+      if (!resend) void capture("member_invited", { userId, organizationId });
```

## 5. Check it

Run `bun dev`, open your `APP_ORIGIN`, and filter the **Network** tab of DevTools by `analytics/events`, with **Preserve log** on. Count only the `POST` requests, one for each event: the browser also sends `OPTIONS` preflights, but not before every `POST`. The payload has the fields that the test in step 2 lists, and no others. In this order:

| Do this | Expect |
| --- | --- |
| Sign up, leave the box empty, and create a workspace | No request |
| Turn sharing on in **Settings → Account**, and create workspace A | One `organization_created`, with your user ID as `distinct_id` and A's as `organization_id` |
| Invite your own address to A | An error in the form, and no request |
| Invite someone else to A | One `member_invited`, with the same two IDs |
| Resend that invitation | No request |
| Create workspace B, and invite someone to it | One of each event, both with a new `organization_id`, B's |
| Create workspace C, then invite someone to your first workspace instead | One of each event, with two different `organization_id`s |
| Turn sharing off, and invite someone to C | No request |
| Turn sharing on, remove `POSTHOG_PROJECT_TOKEN`, restart, and create workspace D | The box is gone, and no request |
| Restore the token, restart, sign out, sign up with another address, and create a workspace | The box is empty, and no request |

Then look for the events in your PostHog project. The response shows whether PostHog accepted an event, but says `ok` for an unknown token too.

## 6. Build the funnel

In PostHog, create a **Funnel** insight:

1. Add the steps `organization_created` and `member_invited`, in **Sequential** order.
2. Set **Aggregating by** to this [SQL expression](https://posthog.com/docs/sql/expressions):

   ```sql
   concat(distinct_id, ' ', properties.organization_id)
   ```

3. Set the **Conversion window limit** to the time you give people, such as 14 days. The [date range](https://posthog.com/docs/product-analytics/funnels#conversion-window-limit) applies to both steps, so end it 14 days after the last creation you want to judge, and filter the first step to the period you want.

Filter it to your own `distinct_id`: A and B should convert, but not C. If this is also your production project, then delete your test person with its events, and remove the token from `.env.local`.

By default, a funnel counts people: someone who creates C, but invites a teammate only to another organization, would convert. The expression counts each pair of creator and organization instead, so a person who creates three counts three times.

The result is the share of recorded creations that a recorded invitation by the creator followed. People who did not consent are not in it. Someone who withdraws consent before inviting, or whose invitation an ad blocker or a lost response kept from being recorded, counts as not having invited. `member_invited` means that the invitation exists, not that the email arrived.

### Compare with your database

This query covers everyone. It counts invitations by any member, not only the creator, and misses organizations and invitations that have been deleted:

```sql
select
  date_trunc('week', o.created_at) as week,
  count(*) as created,
  count(*) filter (where exists (
    select from invitation i
    where i.organization_id = o.id
      and i.created_at < o.created_at + interval '14 days'
  )) as invited
from organization o
-- Only weeks in which everyone has had the 14 days
where o.created_at < date_trunc('week', now() - interval '14 days')
group by 1
order by 1;
```

## 7. Add more events

Add the name to the type of `event` in `capture`, call it where the action succeeds, and add the event to the consent box. Then raise `CONSENT_VERSION`.

- **Say what was done, not what was written.** `invitation_accepted` is fine. A name, a title, a search or an error message is not.
- **Send page views by route, not by address.** `/$organizationSlug/settings/members` has no slug in it. The router has it as the `fullPath` of the last match. Let `capture` take it, and send it as the `$pathname` of a `$pageview`.
- **Use the API for events that you cannot afford to miss,** such as payments, as [PostHog recommends](https://posthog.com/docs/product-analytics/best-practices). It cannot read `localStorage`, so keep the consent in the database then.
- **Use the SDK for feature flags or replay.** Start it only after consent, and stop it on withdrawal and sign-out. Remove page addresses from its events and its replays.

## Before you launch

- Describe this in your privacy policy, the IP address included, and have whoever is responsible for it check the text of the consent box.
- Update [Personal Data](../security/personal-data.md): PostHog receives both IDs, the IP address and the browser's usual headers when someone who allowed it creates an organization or invites a member. `analytics-consent:<user ID>` stays in `localStorage` after sign-out, and the sentence that there are no analytics is no longer true.
- When someone deletes their account, delete their events too. Your database no longer has the user ID by then, so hand it to a queue that retries, such as [Cloudflare Queues](https://developers.cloudflare.com/queues/), from Better Auth's [`afterDelete`](../auth/index.md#deleting-an-account). If that fails too, log the ID, or nobody can find the person later. The consumer calls PostHog's [`bulk_delete`](https://posthog.com/docs/privacy/data-storage#bulk-delete-response) with the ID in `distinct_ids` and `delete_events: true`, and retries if `deletion_errors` has entries, also with status 202. Its personal API key is a secret of that Worker: never put it in a `VITE_` variable. Withdrawing consent deletes nothing that was sent.
- If you add a Content Security Policy to the app, allow your `POSTHOG_HOST` in `connect-src`.
