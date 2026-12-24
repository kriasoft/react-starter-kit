# Can Alchemy replace Terraform here?

**No-go for now.** Alchemy can express these two resources well, but none of its ways to share state is as good as HCP Terraform's in permissions, locking and recovery together. If HCP itself is the problem, move to OpenTofu with Scalr.

Evaluated with `alchemy` and `@alchemy.run/cloudflare` 2.0.0-beta.88, the newest release as of December 2026. Each finding is marked:

- **[source]** – read in Alchemy's or Wrangler's code at the installed version
- **[tested]** – asserted by `infra.test.ts`, which runs Alchemy's real planner and provider against a fake Cloudflare API
- **[offline]** – observed the same way in a one-off experiment that is not in the repository
- **[docs]** – stated in the linked documentation
- **[unverified]** – inferred. Nothing has run against a live Cloudflare or Scalr account

Terraform is optional here: by default, `bun hyperdrive:*` and Wrangler commands create both resources, without shared state ([ADR-0002](../docs/adr/0002-opentofu-wrangler-boundary.md)). This document compares Alchemy with the Terraform setup only, not with that default.

The prototype keeps state in local files. That suits an evaluation by one person, but a team needs a shared store, so the comparison below assumes `Cloudflare.state()`, the one that needs no other service.

## 1. Setup of a new clone

|  | HCP Terraform | Alchemy |
| --- | --- | --- |
| Accounts | HCP organization, Cloudflare | Cloudflare |
| Tools | Terraform 1.12, `terraform login` | None; installed with `bun install` |
| Configuration | 2 `main.tf` files, 2 workspaces, 2 settings and 7 variables in each | 1 `alchemy.run.ts` |
| Secrets | Stored once in the workspace; runs execute there | Exported in the shell for every command, on every machine that deploys |
| State | Provided | A Worker with Durable Objects and two secrets per stage, created on first use |
| Wrong-stage risk | Each workspace has its own values, though a local `TF_VAR_*` can override them | Nothing ties the exported values to the stage |

Alchemy has fewer steps. It gives up central storage of the credentials, and its token must be far more powerful ([section 3](#3-token-permissions)).

## 2. State

**Who can read the database password.** Anyone with the state store's bearer token. State holds the password in plain form ([offline]; [documented](https://github.com/alchemy-run/alchemy/blob/v2.0.0-beta.88/website/src/content/docs/cli/state.mdx#L69)), which the store encrypts at rest with a key kept in the account's Secrets Store. The store is a public `workers.dev` Worker that checks [one bearer token](https://github.com/alchemy-run/alchemy/blob/v2.0.0-beta.88/packages/cloudflare/src/StateStore/Api.ts#L176) [source], which each machine caches under `~/.alchemy`. The token both reads and writes; there is no read-only one ([#3486](https://github.com/alchemy-run/alchemy/issues/3486), open). HCP also stores the password in state, encrypted, behind user accounts and workspace permissions. Alchemy can also [encrypt secrets in the client](https://github.com/alchemy-run/alchemy/blob/v2.0.0-beta.88/website/src/content/docs/state-store/index.mdx#encrypting-secrets), with a passphrase or a cloud KMS key [docs]. That closes this gap, at the price of one more secret to keep and never lose. The prototype's local files hold the password in plain form, readable only by their owner [source].

**Staging and production.** Each stage can have its own store, with its own bearer token and encryption key, by giving it a separate `workerName` [source]. In one Cloudflare account this only prevents accidents: Secrets Store and Workers permissions cover the whole account, so a staging token that can bootstrap or reach its store can likely reach production's too [unverified]. Real isolation needs two accounts.

**Concurrent deploys.** Not prevented. Local files have no lock, and the Cloudflare store [holds no lock](https://github.com/alchemy-run/alchemy/blob/v2.0.0-beta.88/packages/alchemy/src/State/HttpStateStore.ts#L126) [source], so two deploys can interleave. A GitHub `concurrency` group covers CI only, not a laptop. HCP locks the workspace. Alchemy's [Postgres store](https://github.com/alchemy-run/alchemy/blob/v2.0.0-beta.88/website/src/content/docs/state-store/index.mdx#postgres-state-store) does lock [docs], see [section 6](#6-recommendation).

**Recovery after state loss.**

| Lost | Alchemy | HCP Terraform |
| --- | --- | --- |
| All state | `deploy` finds both resources by name. It updated Hyperdrive in place, kept its ID and did not touch the bucket [tested] | Restore an earlier state version, or add `import` blocks |
| A bad write | No history or restore command [source]. Durable Objects have [30-day point-in-time recovery](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/), but only code inside the object can start it, and Alchemy has none | Roll back to an earlier version |
| The encryption key | The state is unreadable; start from an empty store and adopt [source] | Not applicable |

Losing everything is easy to recover from here, because names are fixed and there are two resources. But the same silent adoption is a hazard: a typo in `projectSlug` can take over another project's resource, and it overwrites settings the code does not mention. Adopting a bucket without declaring its lifecycle rules or public access [removed the rules](https://github.com/alchemy-run/alchemy/blob/v2.0.0-beta.88/packages/cloudflare/src/R2/Bucket.ts#L1151) and [turned `r2.dev` access off](https://github.com/alchemy-run/alchemy/blob/v2.0.0-beta.88/packages/cloudflare/src/R2/Bucket.ts#L1528) [offline].

**Drift.** `plan` compares the code with state, not with Cloudflare: when caching was turned back on outside Alchemy, `plan` reported no change [offline]. `drift` caught that, but reported the bucket in sync after its CORS origins became `*` [offline]. The bucket fix ([#3445](https://github.com/alchemy-run/alchemy/pull/3445)) is merged but not released. `terraform plan` refreshes from Cloudflare first.

## 3. Token permissions

| Token | Needs | Can delete the uploads bucket |
| --- | --- | --- |
| Terraform | Hyperdrive Edit; Workers R2 Storage Edit with uploads on | Yes, with uploads on |
| Alchemy, local state (the prototype) | The same as Terraform | Yes, with uploads on |
| Alchemy, Cloudflare state | The same, plus **Workers Scripts Edit** and **Secrets Store Edit** for the state store | Yes, with uploads on |
| App deploy, documented today | The **Edit Cloudflare Workers** template | **Yes**, see below |
| App deploy, least privilege | Candidate: a custom token with only Workers Scripts Edit, plus Workers Routes Edit if the zone needs it [unverified] | No |

- Alchemy's CI guide [requires Secrets Store Write](https://github.com/alchemy-run/alchemy/blob/v2.0.0-beta.88/website/src/content/docs/environments/ci.mdx#L465) even to read state [docs]. Terraform's token deliberately has no Worker permission; this one could replace any Worker in the account.
- No token can be limited to one bucket for this: bucket-scoped tokens cover [objects only](https://developers.cloudflare.com/r2/api/tokens/) [docs].
- **"Shipping a Worker must never require permission to delete the uploads bucket" is broken by today's documented token.** The [Edit Cloudflare Workers template](https://developers.cloudflare.com/fundamentals/api/reference/template/) includes Workers R2 Storage Write [docs]. The deploy does not appear to need it, so a custom token should fix this. It is independent of Alchemy and worth doing either way.
- Wrangler does not need R2 access to check a bucket binding: it treats a 403 as "skip" and continues [source, Wrangler 4.176.0]. Whether Cloudflare's upload endpoint accepts the binding without it is [unverified]. Test a custom token on staging before relying on it.
- `RemovalPolicy.protect()` limits Alchemy, not the token. Anyone holding the token can still delete the bucket through the API.

## 4. Cutover and rollback

Not needed for a no-go; this is how it would work. The prototype's `-alchemy` names exist so that it cannot take over the real resources by accident. Cutover does so on purpose, one stage at a time, staging first. None of it has run live [unverified].

**Cutover**

1. Stop all Terraform applies. Download the state from HCP and treat it as a password. Record the Hyperdrive ID, origin, caching and connection limit, and the bucket's location, jurisdiction, lifecycle rules, CORS policy, `r2.dev` setting, custom domains and locks. Check that only one Hyperdrive configuration has the name.
2. In the code, drop the `-alchemy` suffix so that names equal Terraform's (`<slug>-<stage>` and `<slug>-<stage>-uploads`). Give the stack a new `stackName`: in the prototype's own state this would be a rename, which is refused.
3. Set `connectionLimit` to the recorded value, or adoption resets it to 20. Declare the recorded lifecycle rules, CORS policy and `r2.dev` setting exactly. Alchemy resets these three if they are left out [offline], and a wrong lifecycle rule can expire objects. It leaves undeclared locks alone [source].
4. Export the **current** database values; adoption sends them, password included.
5. Run `plan`. Continue only if it shows every resource as adopted, and nothing to create, replace or delete. A create means a name does not match.
6. Run `deploy`. `hyperdrive_id` must equal the recorded one, so no Worker needs a redeploy. Compare the bucket settings with step 1, then test a query and an upload.
7. Run both side by side for a trial period, without any Terraform apply.
8. In that stage's root only, replace `module "edge"` and its two outputs with a `removed` block. Leave the module itself alone, because the other stage uses it. Apply only if the plan forgets the resources and destroys nothing.

```hcl
removed {
  from = module.edge
  lifecycle {
    destroy = false
  }
}
```

With Terraform's names, the deploy sent one Hyperdrive update to the same ID, and no bucket or object delete [offline].

**Rollback**

1. Stop using Alchemy for that stage. Never run `destroy`; its state can simply be abandoned.
2. After step 8 only: restore the root's original code, then add `import` blocks for the [Hyperdrive configuration](https://registry.terraform.io/providers/cloudflare/cloudflare/latest/docs/resources/hyperdrive_config#import) and the [bucket](https://registry.terraform.io/providers/cloudflare/cloudflare/latest/docs/resources/r2_bucket#import). The provider [cannot import the CORS policy](https://registry.terraform.io/providers/cloudflare/cloudflare/latest/docs/resources/r2_bucket_cors#import) [docs], so the plan creates it, which should write the same policy again.
3. Run `terraform plan`, and apply only if it replaces and destroys nothing. Terraform cannot see a changed password, because Cloudflare never returns it. If it was rotated since step 1, update the workspace variable and confirm that the plan updates Hyperdrive.
4. Test a query on a new connection, and an upload.

## 5. Should Workers move later?

Not now, and not together with this decision.

- **[#4072](https://github.com/alchemy-run/alchemy/issues/4072), open.** Worker deploys fail with HTTP 500 on accounts that were never on a paid plan, because of the colons in [Alchemy's ownership tags](https://github.com/alchemy-run/alchemy/blob/v2.0.0-beta.88/packages/cloudflare/src/Workers/WorkerProvider.ts#L2138). The starter supports the Free plan, so this alone blocks it. The state store's own Worker has no such tags [source].
- **[#2757](https://github.com/alchemy-run/alchemy/issues/2757), open.** It reports that an Alchemy upload deletes secrets set with `wrangler secret put`. The code in beta.88 [says the opposite](https://github.com/alchemy-run/alchemy/blob/v2.0.0-beta.88/packages/cloudflare/src/Workers/WorkerProvider.ts#L4294): Cloudflare keeps them, and Alchemy deletes only secrets it uploaded itself [source]. Which is right is [unverified]. Test it on a throwaway Worker first, because losing `BETTER_AUTH_SECRET` takes sign-in down.
- **[#4679](https://github.com/alchemy-run/alchemy/issues/4679), open.** `plan` and `drift` miss a deployment made with another tool, so a Wrangler hotfix or dashboard rollback goes unnoticed.
- **Local dev.** `alchemy dev` is optional, and `bun dev` could stay as it is. If adopted, it runs Workers in workerd rather than Bun, connects to the real database unless Hyperdrive gets a local `dev` origin [source], and [shares one stage between worktrees](https://github.com/alchemy-run/alchemy/blob/v2.0.0-beta.88/website/src/content/docs/environments/local-development.mdx#one-dev-stage-per-worktree) by default [docs].
- **Migration order.** `deploy.yml` migrates the database, then deploys api, app and site. Alchemy orders resources by dependency, so it would need explicit dependencies, or to own the migrations too. Keeping migrations a separate step that runs first is simpler.
- **Permissions.** Workers in this stack would share its token, which can delete the uploads bucket. They need a second stack with its own token.

Revisit when #4072 and #4679 are closed and a live test settles #2757.

## 6. Recommendation

**No-go**, because setup and recovery are worse where it matters:

1. Sharing state through Cloudflare gives the infrastructure token write access to every Worker and the Secrets Store in the account. It also [deploys a Worker](https://github.com/alchemy-run/alchemy/blob/v2.0.0-beta.88/packages/cloudflare/src/StateStore/Deploy.ts#L90) that bundles Alchemy and Effect, which we do not allow.
2. State has no lock, and no practical way back to an earlier version.
3. `plan` does not notice changes made outside Alchemy, and in this release `drift` misses bucket changes.
4. It is a beta whose fixes for real problems, such as [first writes to a new store failing](https://github.com/alchemy-run/alchemy/pull/3954), are merged but unreleased.

Keeping state in Postgres would fix the lock and avoid both the wider token and the Worker. It needs a database, role and credential that exist before the first deploy, its recovery depends on that database's backups, and points 3 and 4 remain. It is the option to try first if Alchemy is reconsidered.

What Alchemy does better: fewer setup steps, TypeScript with real tests, no separate CLI, easy recovery from losing all state, and protection that still holds when a resource is removed from the code, unlike `prevent_destroy`.

**OpenTofu with Scalr** is the better way off HCP Terraform, as it should keep the modules, the remote runs and the central variables. Scalr documents [state encryption, version history and rollback](https://docs.scalr.io/docs/state-management), and [50 free runs a month](https://scalr.com/pricing) [docs]. Whether a run locks state was not stated on the pages read. Confirm that and the CLI workflow in a trial workspace before switching [unverified]. Until then, stay on HCP Terraform.

**Look at Alchemy again when** 2.0 is stable, with drift detection for R2 released.
