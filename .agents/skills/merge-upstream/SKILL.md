---
name: merge-upstream
description: Merge React Starter Kit updates into main, preserving this project's identity, scope, and behavior. Use when asked to sync, pull, or merge the starter kit, the upstream template, or its `upstream` or `seed` remote. Not for syncing a fork of this app with the app's own repository.
---

# Merge upstream updates

Here, "upstream" is React Starter Kit, whatever its remote is called, and `main` is upstream plus this project's divergence. Syncing is normally a maintainer's task: contributors get kit updates from the project's own repository.

## Core rule

**Upstream owns mechanism. This project owns identity and scope.**

Adopt from upstream: dependency and toolchain versions, build and config structure, framework API updates, refactors, newly required bindings and variables.

Keep local: names, domains, routes, worker and service identifiers; product copy and positioning; plans, features, scope; project-only integrations and config; deliberate additions and deletions.

When a hunk mixes both, take upstream's structure and reapply local values. **Never take a whole side merely to clear a conflict** — whole-file resolution is valid only where a rule below makes that side authoritative. The repository defines what counts as local identity and scope: `AGENTS.md`, `docs/adr/`, `docs/product/`, and the current config on `main`.

## Find the kit's remote

Remote names are local, and in a fork of a public app `upstream` may be the app's own repository. So go by the URL, not the name. List the remotes, without any credentials in their URLs:

```bash
git remote -v | sed 's#//[^/@]*@#//#'
```

The kit is `kriasoft/react-starter-kit` on GitHub, over HTTPS or SSH. If a URL only might be the kit, such as an SSH host alias or a mirror, ask.

- **`upstream` is another repository** – if the request could mean that one, such as "merge upstream", ask which is meant before you change anything.
- **A remote is the kit** – use it as it is, whatever its name. If `origin` is the kit, this is the kit's own repository or a project without a repository of its own: stop and ask.
- **No remote is the kit** – add it as `upstream`. If that name is taken, offer `rsk` instead:

  ```bash
  git remote add -t main --no-tags upstream https://github.com/kriasoft/react-starter-kit.git
  ```

Never repoint, rename or remove an existing remote.

`gh` prefers a remote named `upstream` to `origin`, so it could open this project's issues and pull requests in the kit's public repository. If the kit's remote is `upstream` and `gh` is installed, check `gh repo set-default --view`. If it names no repository, run `gh repo set-default origin`. Warn the user if that fails, or if the default is the kit.

## Merge

Set `KIT` to the remote you found. In a new shell, set it again, and `MB` and `ROOT` to the commits printed below:

```bash
KIT=<remote>

git status --short   # must be clean
git replace -l       # must be empty: stop and ask, an interrupted sync may have left a graft

git fetch --no-tags "$KIT"   # upstream's old tags would mix with this project's

MB=$(git merge-base main "$KIT/main"); echo "$MB"
```

If that prints nothing, first rule out a shallow clone: if `git rev-parse --is-shallow-repository` prints `true`, run `git fetch --unshallow origin` and try again. Otherwise the project was probably generated with GitHub's "Use this template", which copies the files but not the history. Its first commit has the same tree as the upstream commit it was copied from, so find that one:

```bash
ROOT=$(git rev-list --max-parents=0 main); echo "$ROOT"
MB=$(git log --format='%H %T' "$KIT/main" | awk -v t="$(git rev-parse "$ROOT^{tree}")" '$2 == t { print $1; exit }'); echo "$MB"
```

If this prints several roots, or no upstream commit, stop and ask.

Read `git log "$MB..$KIT/main"` in full, in parts if the output is cut off. If it is empty, the project is up to date: stop.

The messages name what a merge can't do or show, such as data to check first, a sign-in method that goes away, or a deploy that must follow the migration at once. Before you merge, tell the user which of these apply to this project, and ask for the decisions they need. Repeat what is still open in your final report.

Check whether the merge upgrades Drizzle from 0.x:

```bash
git ls-tree -r --name-only main | grep migrations/meta/_journal.json         # this project
git ls-tree -r --name-only "$KIT/main" | grep migrations/meta/_journal.json  # upstream
```

If only the first prints a file, read "Upgrade a project" in the description of https://github.com/kriasoft/react-starter-kit/pull/2267 now (`gh pr view https://github.com/kriasoft/react-starter-kit/pull/2267 --json body --jq .body`). Its step 1 needs the old version, so before you merge, ask the user to confirm that every shared database has run all migrations of `main`. Don't connect to one yourself.

If you had to find `MB` by its tree, connect the two histories now, right before the merge, so that no graft stays behind while you wait for an answer:

```bash
git replace --graft "$ROOT" "$MB"
```

Then merge:

```bash
git switch -c "chore/merge-upstream-$(git rev-parse --short "$KIT/main")" main &&
  git -c merge.conflictStyle=zdiff3 merge --no-ff --no-commit --no-rerere-autoupdate "$KIT/main"
git diff --name-only --diff-filter=U   # unresolved conflicts
```

If you added a graft, remove it as soon as the merge command returns, even if it failed: `git replace -d "$ROOT"`. Only the first sync needs it: the merge commit makes the kit's `main` a real ancestor, unless it is squashed or rebased.

`--no-commit` stops git auto-committing a clean merge, so the commit and its subject are always ours to write. `--no-rerere-autoupdate` keeps every conflict in that list even when `rerere` has a recorded resolution to replay. If the branch already exists, an earlier sync was left unfinished — inspect it and resume or delete it deliberately, never force-reset over it.

`rerere` writes its replayed resolution straight into the working tree, so a conflicted file can arrive already looking finished. Treat pre-filled content as unreviewed; `git rerere forget <path>` to redo it.

In ordinary text conflicts `zdiff3` includes the merge base, which is how to tell deliberate local divergence from a line upstream simply changed. Where there is no usable inline base — binary, add/add, modify/delete — read the index stages instead: `git ls-files -u <path>` lists which exist, then `git show :1:<path>` base, `:2:` ours, `:3:` theirs. Only the sides that still have content are present, so add/add has no base and a modify/delete has no stage for the side that deleted. For an ambiguous hunk, read the commit behind it: `git log -p "$MB..$KIT/main" -- <path>`.

Resolve, stage each resolved path, then commit with the subject in **Land**.

## Resolution rules

- **Infra, Wrangler, OpenTofu** — keep local names, hostnames, zones, routes, IDs, and values; adopt upstream compatibility dates, new bindings, and newly required variables, then fill in local values. If a root in `infra/envs/` is applied, keep its `cloud` or `backend` block even when upstream moves to another host, and report it: `init` against a new host does not move the state.
- **Env files** — union: keep local values and project-only keys, add new upstream keys, and drop upstream-deleted keys only when the mechanism behind them is also gone.
- **Renamed keys** — a key that upstream drops while adding another for the same setting is renamed: read the commit behind it. Move the local value to the new name everywhere tracked, project-only files included, and keep no alias. Git does not carry the rename to ignored env files, GitHub variables and secrets, Worker secrets or container hosts. Do not read or change those. List each old and new name for the user, with where it may be set. An old name can fail silently, by falling back to a committed default.
- **Manifests** — adopt upstream versions and upstream's own scripts; keep project-only dependencies and scripts still in use; drop local entries an upstream migration made obsolete.
- **Lockfile** — never hand-merge: resolve every manifest first, take upstream's lockfile, then `bun install` and stage the regenerated result.
- **App catalogs** — never hand-merge `apps/app/locales/en.po`: resolve the code first, take either side, then run `bun i18n:extract` and stage the result.
- **Product copy — marketing pages, docs** — local copy and positioning are authoritative; port only technical changes.
- **App and API code** — prefer upstream's refactor, then reapply local behavior on the new structure; a rewritten config or key list must still carry project-only keys.
- **UI** — keep local token values, fonts, radius, variants and wrappers; adopt upstream's shared CSS and component API changes. For a primitive edited here, compare base, ours and theirs, and reapply only the local edit. Even after a clean merge, search local code for the classes of every token upstream renamed or removed, such as `text-destructive-foreground`: Tailwind drops an unknown class without an error. Look at the affected screens in light and dark.
- **Migrations** — keep this project's `packages/db/migrations/`, never upstream's. Whenever `git diff --name-only "$MB" MERGE_HEAD -- '*/migrations/*'` lists a file, even without a conflict, resolve `packages/db/schema/`, the manifests and the lockfile, then follow steps 2 to 4 of "From React Starter Kit" in `docs/database/migrations.md`, and stage the result. If `db:generate` asks about a rename, pass the `--hints` it prints with the answer that the commit messages from step 2 support, and ask the user if they support none.
- **Upgrade from Drizzle 0.x** — if the check before the merge found one, convert the history after you restore it in step 3 and before `db:generate`, with steps 2 to 4 of "Upgrade a project". If nobody confirmed its step 1, stop and ask: it explains how to do it with the merge open. Convert this project's own tables, relations and `db.query` filters as upstream did its own. `bun db:generate --explain` must then list only the kit's schema changes: never let a migration rename constraints or columns, or recreate indexes, because of the upgrade. Never edit a time in the journal. Tell the user to migrate a copy of production before release.
- **ADRs** — match inherited records by subject, not number. Follow upstream's renames, rewrites, merges and deletions, carrying local reasoning that still applies into the surviving record, or into an ADR of this project's own if none survives. Local ADRs keep their numbers, in upstream's `NNNN-` format. An incoming ADR collides when this project ever used its number for another decision, deleted ADRs included; give it the next number per `docs/adr/template.md`, keep that number in later merges, and update its heading and every reference except links to upstream's site.
- **Local deletion vs upstream edit, and upstream renames** — deliberate deletions stay deleted; follow renames, carrying local content to the new path. Git moves only tracked files, so when a directory moves, list what stayed behind (`git status --short --ignored`) and tell the user which local env and config files to move.

Don't bring in upstream features that conflict with documented product scope.

## Verify

```bash
bun install --frozen-lockfile && bun run format:check && bun lint && bun typecheck && bun run test -- --run && bun run build
```

Also run `bun docs:check` on every merge — it rejects two ADRs with one number, which git merges cleanly — and `bun infra:check` when `infra/` changed. If you generated a migration, run `bun db:check`, and ask the user before running `bun db:migrate`: only it compares the files with what a database ran.

`--frozen-lockfile` fails if the manifests and lockfile disagree, which is what verification should prove. Green checks are still necessary, not sufficient — they cannot see lost identity or copy. Compare the result against each endpoint, per conflicted file and overall:

```bash
git diff main..HEAD -- <path>          # upstream's mechanism, plus adaptations it forced
git diff "$KIT/main"..HEAD -- <path>   # the fork's divergence as it now stands
```

These are endpoint comparisons, not per-side attribution: a local value may legitimately move or change shape in the first diff when upstream restructures around it, and the second carries the fork's whole history, not just this merge. What matters is that every difference is explainable — upstream mechanism adopted, or local intent kept. An unexplainable one is a bad resolution.

Then confirm:

- no leftover conflict markers: `git diff --check main..HEAD | grep 'conflict marker'` — they survive in files no build step reads, such as env and docs
- no upstream branding, placeholder values, or template copy in changed files
- no local config or key silently dropped by an upstream refactor
- no stale paths, call sites or variable names left by an upstream rename
- every ADR reference, code comments included, names an existing record and the intended one: `git grep -nE 'ADR-[0-9]+|adr/[0-9]+'`
- `AGENTS.md` invariants still hold
- nothing unexpected in files that auto-merged (`git diff main..HEAD --stat`)

## Land

Commit subject `chore: merge upstream up to <short-sha>`, notable resolutions in the body. Then, once verification passes:

```bash
git switch main && git merge --ff-only <branch> && git branch -d <branch>
```

If a key was renamed, tell the user to set the new name in every external place before anyone pushes `main`, which can deploy to staging, and to remove the old one once every environment is deployed.

If `--ff-only` is refused, `main` advanced during the merge: integrate the new `main` into the branch and re-verify before landing.

## Escalate

Stop and report — file, upstream intent, local intent, the open choice — instead of guessing, when `db:migrate` refuses a database that is not disposable, when upstream changes live-data semantics, ships a feature against documented product scope, or when preserving both mechanism and local behavior is genuinely ambiguous.
