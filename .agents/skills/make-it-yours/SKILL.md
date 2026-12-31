---
name: make-it-yours
description: Turn a copy of React Starter Kit into the user's own product by replacing the kit's name, slug, domains, marketing copy and repository files. Use when asked to make this project ours, to rebrand, rename or personalize the project, or to remove the starter kit's branding. Not for visual changes such as colors, fonts or component styles.
---

# Make it yours

The steps are "Make It Yours" in `docs/getting-started/quick-start.md`, with the deployment checklist steps it names and the sections they link to. Read them first and work through them. This file adds only what an agent needs to know.

## Boundaries

- Edit files in the working tree and leave the changes uncommitted for review. No deploys, migrations (`bun run setup` runs them), OpenTofu plan or apply, secrets, DNS or GitHub settings.
- Edit `wrangler.jsonc` by hand. `scripts/deploy-target.ts --apply-overrides` deletes its comments.
- Never invent features, prices, customers, testimonials, legal terms, contact details, social links or IDs. Without the fact, write neutral copy or remove the element.

## Before you edit

Run `git status --short` and `git stash create`. The second prints a commit that holds the user's uncommitted changes and touches nothing; if it succeeds and prints nothing, use `HEAD`. Note it as the baseline. If it fails, stop and report the error. The baseline leaves out untracked files, so do not edit those. Never stash, revert, reformat or commit the user's changes.

Values that are no longer the kit's are the user's decisions: keep them. Use the name, slug, domain or company among them to finish a half-done rename, and do not extend their other edits. If two of them disagree, or the request contradicts one, ask.

A new worker name creates a second worker instead of renaming the first, a new OpenTofu workspace name leaves its state behind, and passkeys stop working on another domain. So change any of them only once you know that nothing is deployed or provisioned yet, or the user agrees. Placeholders prove nothing: CI can deploy with the domain and Hyperdrive ID from GitHub variables. Without an answer, leave them all.

## Ask once

Take what the request and the repository already answer, then ask for the rest in one message:

- Whether the project is deployed anywhere, and whether it uses the optional OpenTofu in `infra/`
- Product name
- Slug, the prefix of worker and Hyperdrive names, and of OpenTofu workspaces if used. Suggest one within the checklist's limits.
- Production domain: one hostname for the site, app and API. Staging is `staging.` in front of it unless the user says otherwise.
- Company, for the copyright line
- Public contact email, and whether security and conduct reports may go there too
- What the product does and for whom, plus any public links to show
- Whether it will sell the plans in `packages/shared/plans.ts`

Say that whatever they skip stays a placeholder, with two exceptions. Text that would be false or send people to Kriasoft, such as the kit's links and contact addresses, is neutralized or removed, and a policy without an address for reports is deleted. Then wait for the answer. If it leaves something open, report it instead of asking again or guessing.

## Judgment

- **Marketing pages.** Most of their text describes the kit without naming it: templates, cloning, the tech stack, "Try the Demo". Read each page in full, title and description included. Claim only what the user told you or `docs/features/` lists. A page with nothing true to say goes, along with every link to it. `pricing.astro` lists the app's own plans, without amounts, which are only in Stripe: keep it unless the user will not sell them.
- **`example` has several meanings.** Replace it where it names this project: worker names, service bindings, domains, and comments that state one of those names. Leave it in tests, seeds, email previews, input placeholders, CI, general explanations, and the local database's name, because renaming that abandons the developer's data.
- **`rsk-postgres`** is the local Postgres container, shared by every project made from the kit. Leave it, also in `docs/`. Projects that keep the database name `example` also share their data, so mention that in the report.
- **`infra/`** is optional: leave it alone unless the user uses OpenTofu. Then replace the `example` prefix of the workspace names too. `hostname` and `organization` name their Scalr account and environment, not the slug: leave them unless they give the names.
- **`EMAIL_FROM`** needs a domain verified in Resend. Leave it unless the user gives a sender.
- **README.** Describe the product, and keep the setup, development and update instructions that still apply. Do not state a license for the product, or present `LICENSE` as one: it covers the kit's code.
- **`CONTRIBUTING.md`.** Write it for the user's own team, without the kit's contribution terms and fork workflow unless the user wants them. For schema changes, point to `docs/database/migrations.md`.
- **`SECURITY.md`.** The template's response times, supported versions and safe harbor are promises: include only those the user made. Without an address for security reports, delete the file and the links to it. Do the same with `CODE_OF_CONDUCT.md` and conduct reports.
- **What stays from the kit.** `LICENSE`, `appInfo`, the billing guide link that only `bun dev` shows, the `merge-upstream` skill with the kit's URL and any remote for the kit, the Neon referral link in `.env`, and, unless the user asks, `docs/` and the links to the kit's docs in the READMEs under `apps/`, `packages/` and `infra/`.

## Verify

1. Run `bun install --frozen-lockfile` if `node_modules` is missing. Format the files you changed with `bunx oxfmt <files>`, except those the user had already edited: format your own lines there by hand.

2. Look for leftovers. Fix them, or know why they stay:

   ```bash
   git grep -nIiE 'kriasoft|react[- ]?starter|starter kit|koistya|discord' -- ':!docs' ':!.agents' ':!LICENSE'
   git grep -nIiE 'example' -- .env 'apps/*/wrangler.jsonc' 'apps/*/public/site.manifest' apps/site/astro.config.mjs
   bun --no-env-file scripts/deploy-target.ts staging
   bun --no-env-file scripts/deploy-target.ts production
   ```

   The last two only read. On a project that is not set up yet they fail on the Hyperdrive ID; any other error is a missed value or an open answer.

3. Run the checks. No test depends on the placeholder name or domain, so fix the cause of a failure, not the test. If the user's own edit causes it, report it.

   ```bash
   bun run format:check && bun lint && bun typecheck && bun run test --run && bun run build && bun docs:check
   ```

   If `infra/` changed and OpenTofu is installed, also run `bun infra:check`. It needs no credentials and reads no state.

4. Read `git diff <baseline>` in full. It must not touch tests, seeds, email previews, workflows or `bun.lock`, lose a comment in `wrangler.jsonc`, or change an edit the user made. Files you created are not in it: `git status --short` lists them.

## Report

- What changed, with the values used
- What you left on purpose, and why, the Neon referral link included
- What the site promises that the app cannot do yet
- What needs a person: open answers, icons, Hyperdrive IDs, the Scalr account and environment if they use OpenTofu, a verified sender, the GitHub `DEPLOY_*` variables of a deployed project, which override the files, and a review of the copy and policies
- Once nothing is open, that this skill can be deleted, with its symlink in `.claude/skills/`
