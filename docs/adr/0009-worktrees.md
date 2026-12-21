# ADR-0009 Worktrees isolate themselves through `.env.local`

## Context

Agents and orchestrators run several checkouts of the repository at once as linked Git worktrees. Each copies the same `.env`, so without help they share ports, which makes the second `bun dev` fail, and a database, which lets a migration in one break another. Orchestrators differ in what they offer: some run a setup command, some run nothing.

## Decision

- **The repository isolates itself.** `scripts/worktree.ts` runs on `postinstall`, so any tool needs at most one setup command, `bun run setup`, and a plain `git worktree add` followed by `bun install` works too.
- **`.env.local` is the interface.** The script appends a managed block with `APP_ORIGIN`, `SITE_ORIGIN`, `API_ORIGIN` and `DATABASE_URL`, which Vite, Astro, the API and Drizzle already read, so no command needs a wrapper. It is written once and never rewritten, so a developer can edit it.
- **Git is the registry.** A random ID in the worktree's private Git directory marks the block. Unlike the path, it survives a repository move; unlike the name or the creation time, which some filesystems don't report, it is never reused, so a restored block from a removed worktree is replaced. Ports start at a slot derived from the ID and skip slots that any checkout in `git worktree list` configures. The main checkout is never touched.
- **One Postgres server, one database per worktree,** named after the main database, the worktree and its ID: simultaneous setups agree, a deleted block finds its data again while the main database settings are unchanged, and a new worktree under an old name starts empty. Only a local server is inherited, so setup never copies hosted credentials.
- **The root `dev`, each app's `dev` and every development database command that connects repeat the check with `--strict`,** for installs that skip scripts and on each app and API configuration reload. They refuse a block missing a key, and any exported value, later line, root `.env.development*` entry or entry in the env files Bun loads in `packages/db` that would beat it. The block's database must be local and keep the worktree's suffix, so the migration permission in `AGENTS.md` reaches no other checkout's database. Setup requires the private Git directory to point back at this checkout and accepts at most one complete block.

## Alternatives

- **A wrapper command or per-tool scripts** – every orchestrator would need its own adapter, and a plain worktree none.
- **PGlite per worktree** – its socket server failed with two parallel clients.
- **A lock or port registry** – would coordinate worktrees set up at the same moment, whose slots can still collide. Each server refuses a taken port, so a collision fails `bun dev` instead of sharing, and is cheaper than a registry to maintain.

## Consequences

A worktree needs a local Postgres whose role can create databases, also when the main checkout uses a hosted one, and its database outlives it. Anything that reads the four URLs must keep reading `.env.local`, and `.env.development*` must not set them.
