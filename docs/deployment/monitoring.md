# Monitoring

Monitor your Workers in production using Cloudflare's built-in tools and roll back quickly when issues arise.

## Wrangler Tail

Stream live logs from any worker:

```bash
# Tail production API logs
bun wrangler tail --config apps/api/wrangler.jsonc

# Find tRPC requests
bun wrangler tail --config apps/api/wrangler.jsonc --search="/api/trpc"

# Tail staging
bun wrangler tail --config apps/api/wrangler.jsonc --env staging
```

Logs include request metadata, `console.log` output, and uncaught exceptions. The API logs tRPC errors, and exceptions that reach its global error handler, with their [request ID](../api/context.md#request-id) and root cause, such as the Postgres error behind a failed query. SQL parameters are redacted, because they can hold session tokens and email addresses.

## Server Timing

tRPC responses carry a `Server-Timing` header with the time spent in the API, shown as `API` in the **Timing** tab of browser DevTools. If it is high, check the session lookup, queries and calls to other services. If it is low but the request is slow, check the network path to the API. [API Placement](./production-database.md#api-placement) can shorten the first at the cost of the second.

On Workers, the clock [advances only after I/O](https://developers.cloudflare.com/workers/runtime-apis/performance/#performancenow), so the value can miss CPU time. Auth endpoints omit the header, because durations could help reveal which emails are registered.

## Cloudflare Analytics

The Cloudflare dashboard provides per-worker metrics:

- **Workers → Analytics** – request count, error rate, CPU time, duration percentiles
- **Workers → Logs** – real-time and historical log streams
- Set up **notification policies** for error rate spikes or latency increases

### Web Analytics

[Cloudflare Web Analytics](https://developers.cloudflare.com/web-analytics/) measures page views and load times in the visitor's browser. The starter does not use it, and the CSP of the marketing pages blocks its script. If the browser console reports `static.cloudflareinsights.com` as blocked and you did not add the script, Cloudflare injects it: turn that off under **Web Analytics → Manage site**, or allow it as below.

To use it:

1. Update your [privacy information](../security/personal-data.md). The app has no CSP, so its pages are measured too, also for signed-in users.
2. Append this to the `Content-Security-Policy` line in `apps/site/public/_headers`, then deploy:

   ```text
   ; script-src 'self' https://static.cloudflareinsights.com
   ```

3. In the Cloudflare dashboard, select **Web Analytics → Add a site** and your domain.

Cloudflare then injects the script on all subdomains, staging included. [Rules](https://developers.cloudflare.com/web-analytics/configuration-options/rules/) can limit that, but not on the Free plan. The script reports to `/cdn-cgi/rum` on the same domain, which `default-src 'self'` allows. A snippet you add by hand also needs `connect-src 'self' https://cloudflareinsights.com`.

## Product Analytics

The starter collects no usage data. To see how many new workspaces invite someone, [query your database](../recipes/workspace-activation.md). The same page says what to get right before you add a provider such as PostHog.

## Rollback

If a deploy introduces issues, roll back to the previous version:

```bash
# List recent deployments
bun wrangler deployments list --config apps/api/wrangler.jsonc --env=""

# Roll back to the previous stable version
bun wrangler rollback --config apps/api/wrangler.jsonc \
  --env="" \
  --message="Reverting due to auth regression"
```

Repeat for each affected worker (`apps/app/`, `apps/site/`).

> [!WARNING]
> Wrangler rollback reverts worker code but not database migrations. If a deploy included schema changes that the previous code depends on differently, you may need to deploy a fix-forward migration instead. See [Database: Migrations](../database/migrations.md).

> [!WARNING]
> Don't roll back by re-running an older Deploy workflow. It also runs `db:migrate` with that release's version of Drizzle, which can refuse the database or run a migration again.

## Troubleshooting

**Worker size limit** – Cloudflare Workers have a 10 MB compressed size limit (3 MB on the free plan). If you hit it:

- Check for accidentally bundled dependencies
- Move large assets to R2 storage
- Ensure tree shaking is working (check for side-effect imports)

**Database connection issues** – If queries fail or time out:

- Compare the Hyperdrive ID in `wrangler.jsonc`, or in `DEPLOY_HYPERDRIVE_ID` if CI sets it, with what `bun wrangler hyperdrive list` shows for that environment
- Check Neon dashboard for connection limit exhaustion
- Confirm the database isn't in auto-suspended state (first request after suspend is slower)

**Authentication problems** – If sign-in fails in production:

- Verify `BETTER_AUTH_SECRET` is set (`bun wrangler secret list --config apps/api/wrangler.jsonc --env=""`)
- Check `APP_ORIGIN` matches your actual domain (affects cookie domain)
- Confirm OAuth redirect URIs include your production URL. See [Social Providers](../auth/social-providers.md)

## Cost Monitoring

Pricing and included quotas change. Use the current [Workers](https://developers.cloudflare.com/workers/platform/pricing/), [Hyperdrive](https://developers.cloudflare.com/hyperdrive/platform/pricing/), [Neon](https://neon.tech/pricing), and [Resend](https://resend.com/pricing) pages when budgeting, and monitor usage in each provider dashboard.
