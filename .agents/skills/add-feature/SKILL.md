---
name: add-feature
description: Build a product feature end to end, from database table and migration to API, page, tenant isolation test and browser check. Use when asked to add a feature, resource or entity that the app stores and shows, such as projects, tasks or invoices. Not for a change to an existing feature, a page without data, or a change to auth or billing.
---

# Add a feature

The steps are in `docs/recipes/new-feature.md` and the three recipes it lists. Read all four before you edit, and the `AGENTS.md` of each workspace you change. This file adds only what an agent needs to know.

## Before you edit

- Look in `docs/features/` and the code for something that already does this. If there is, say so instead of building a second one.
- Settle the fields, who owns the data and who may change it. Take the simplest answer the request allows and name it in the report. Ask only if the answers lead to different tables or permissions.
- Build what was asked. Editing, deleting and pagination are features of their own.

## Boundaries

- `bun db:migrate` without asking only in a linked worktree. Elsewhere, ask first; the API test needs only the generated migration, so go on with it meanwhile. Never migrate staging or production.
- Every query of organization data runs in `organizationProcedure` and is scoped by `ctx.organizationId`, never by the input, the slug or the session. A row's ID from the client is not proof: filter by both.

## Judgment

- **The example is a pattern.** Use the resource's own name throughout, with an ID prefix that is not taken.
- **Leave out** what the feature does not need, seed data included.

## Verify

1. Prove the API test: without the `where` in the list procedure, it must fail. Do this with `bun dev` stopped, as it would serve the change. Put the `where` back and run it again.
2. Run every command in "Check the Result". The browser test must cover the new page, and see every field the user asked for after a reload.
3. Search the diff for leftovers of the example.

## Report

- What users can do now, and where
- The migration, and which databases ran it
- The choices you made for the user
- Each check with its result, and any you could not run, with the reason. Without the isolation and browser tests, the feature is not finished: say so.
