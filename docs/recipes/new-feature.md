# Add a Feature

Most features are data that an organization owns, with a page to work on it. This guide builds one, Projects, from the table to a browser check. Follow it once as it is, or put your own resource in place of `project`.

With a coding agent, describe the feature and ask for the `add-feature` skill (`/add-feature` in Claude Code or `$add-feature` in Codex). It follows the same steps.

## Before You Start

- Check [what users can already do](../features/index.md).
- Decide who owns the data. The recipes assume an organization; [data of one user](#data-of-one-user) differs in a few places.
- Decide who may change it. The recipes let every member; to limit it to some roles, check them [in the procedure](../database/queries.md#access-control), test that the others are refused, and hide the form from them.

## Steps

1. **[Add a Database Table](./new-table.md)** – the schema and its migration
2. **[Add a tRPC Procedure](./new-procedure.md)** – the API, the test that keeps organizations apart, and the query module
3. **[Add a Page](./new-page.md)** – the form, the list with its loading, empty and error states, the sidebar link, and the browser test

Then add the feature to [`docs/features/`](../features/index.md), in a page of its own if no existing one fits, so that the next person finds it. List a new page in that index and in `docs/README.md`.

## Data of One User

For data that belongs to a user, whatever the organization:

- Refer to `user.id` in the table, and use [`protectedProcedure`](../api/procedures.md#protectedprocedure).
- Keep `userId` in the query key and in `context`.
- Test two users instead of two organizations.
- Outside `$organizationSlug/`, key the page's content by `session.user.id`, as `routes/(app)/settings/account.tsx` does. Otherwise a draft survives an account change in another tab.

## Check the Result

```bash
bun i18n:extract   # Adds the new text to the catalogs
bun run format
bun run test --run   # Before typecheck: it also regenerates the route tree
bun db:check
bun docs:check
bun lint
bun typecheck
bun run test:e2e   # Stop your bun dev first
```

The feature is done when these pass, and both tests cover it: the [API test](./new-procedure.md#3-test-the-isolation), which proves that one organization cannot reach another's data, and the [browser test](./new-page.md#3-check-it-in-a-browser), which proves that the page shows the right one's.
