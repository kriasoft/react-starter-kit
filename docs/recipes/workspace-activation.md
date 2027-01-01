# Measure Workspace Activation

Does a new [workspace](../adr/0032-workspace-in-the-ui.md) become a team, or does its creator stay alone? A first sign is an invitation in its first 14 days. Your database already knows that for every workspace, without sending anything to an analytics provider.

## Query your database

Run this on your production database with any SQL client, such as Neon's SQL Editor. It only reads:

```sql
select
  week,
  count(*) as created,
  count(*) filter (where invited) as invited,
  round(100.0 * count(*) filter (where invited) / count(*)) as percent
from (
  select
    date_trunc('week', o.created_at, 'UTC') as week,
    exists (
      select from invitation i
      where i.organization_id = o.id
        and i.created_at < o.created_at + interval '14 days'
    ) as invited
  from organization o
  -- Only weeks in which every workspace has had its 14 days
  where o.created_at < date_trunc('week', now() - interval '14 days', 'UTC')
) workspaces
group by week
order by week;
```

Each row is the week in which the workspaces were created, and `percent` is the share of them with an invitation in their first 14 days. Change both intervals to give people more or less time.

Before you draw conclusions:

- **An invitation counts whoever sent it and whatever became of it:** accepted, declined, canceled or expired. It does not mean that the email arrived or that anyone joined.
- **Past weeks can change.** A deleted workspace is no longer counted. When someone [deletes their account](../security/personal-data.md#when-someone-deletes-their-account), the workspaces that only they belonged to go too, and so do the invitations they sent, and those sent to their address if it is verified. To compare over time, save each week's result.
- **Your own test workspaces count too.** Exclude them by `o.id`.

To measure another first step, replace `invitation` with the table that records it, such as the `project` of [Add a Database Table](./new-table.md).

## If the database cannot answer

It does not know which pages people open or where they give up. First consider storing the one fact you miss in a table of your own. A provider such as [PostHog](https://posthog.com) adds funnels, trends and replays, and also a copy of personal data that you have to account for and delete.

The kit has no code for that. What follows is a design, not tested code or legal advice: have whoever is responsible for privacy decide whether you need consent, and check what you build and say.

### Ask and remember

If you rely on consent, you have to be able to prove it, and to delete the data once it is withdrawn unless you have another legal basis to keep it ([EDPB Guidelines 05/2020](https://www.edpb.europa.eu/system/files/documents/files/file1/edpb_guidelines_202005_consent_en.pdf), paragraphs 104–108 and 117–119). `localStorage` does neither: it proves nothing to you, and covers one browser.

- **Store each yes as a row in your database:** a random ID, the user, the time, the version of the text they read, when they withdrew, and when the deletion was requested. Keep every version of the text. A refusal needs no row.
- **Make withdrawing as easy as agreeing,** such as the same checkbox in the account settings.
- **Ask again before you share more,** or with someone else. The earlier yes does not cover it.
- **Do not ask before deletion works.** Otherwise you collect what you cannot delete.

### Send little, and from the API

- **Use the row's ID as PostHog's `distinct_id`,** not the user ID, and create a new row for each new yes. Deleting the old data then cannot touch the new. The ID is still personal data, because you can tell whose it is.
- **Check the consent in the API for each event.** A withdrawal then works on all devices at once, and PostHog gets neither the person's IP address nor their browser's headers. Set `$geoip_disable`, or it records the location of your server.
- **Send what was done, not what was written.** A page is its route, such as `/$organizationSlug/settings/members`. Its address has slugs and invitation IDs in it.
- **Analytics must not fail or delay the action.** Better Auth awaits `afterCreateOrganization` and `afterCreateInvitation`, which go in `organizationHooks` in `apps/api/lib/auth.ts`. If one throws, the request fails although the row is saved. Catch every error and set a timeout. On Workers, pass the promise to the execution context's `waitUntil()` instead of awaiting it, or the request can be cut off after the response. `createAuth()` does not get that context yet, so pass it from `apps/api/worker.ts`.

### Delete

Delete from a daily job, not in the request that withdraws: events can still be on their way, and a failed deletion has to be tried again.

- **Call PostHog's [`bulk_delete`](https://posthog.com/docs/privacy/data-storage#bulk-delete-response)** with the row's ID in `distinct_ids` and `delete_events: true`, some hours after the withdrawal, because it covers only the events stored by then.
- **Do not trust status 202.** It also comes with failures: check `deletion_errors`, `events_queued_for_deletion`, and that as many persons were queued as found. Log an ID that is not found: the person did nothing after agreeing, an earlier request already deleted them, or their events have [no person profile](https://posthog.com/docs/privacy/data-storage#deleting-events-without-a-person-profile) and need another way to be deleted.
- **Keep the row when an account is deleted.** Make its `user_id` nullable with `on delete set null`, and let the job mark a row without a user as withdrawn when it first sees it, so that the same delay applies. With `cascade`, nobody could find the person in PostHog again. Remove the row only some weeks after PostHog accepted the deletion, so that you can still look for events that came late.
- **Say in your privacy policy how long it takes.** PostHog deletes events in a batch, usually at the weekend, and its [backups](https://posthog.com/docs/privacy/data-storage#backups) keep them for about two weeks more, and what it stores in Postgres for about 12 months.
- **Schedule it where the API runs.** On Workers, add a [Cron Trigger](https://developers.cloudflare.com/workers/configuration/cron-triggers/) and a `scheduled` handler to `apps/api/worker.ts`. The [container](../deployment/container.md) has no scheduler, so let your host run the job. The PostHog key that can delete is a secret of the API, and never goes into a `VITE_` variable.

Then test it against a real PostHog project until its [deletion status](https://posthog.com/docs/privacy/data-storage#checking-deletion-status) says that the events are gone, and update [Personal Data](../security/personal-data.md): the provider, the new table, and the sentence that there are no analytics.
