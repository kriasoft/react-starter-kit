# ADR-0009 Worktrees isolate themselves through `.env.local`

## Context

Agents and orchestrators run several checkouts of the repository at once as linked Git worktrees. Each copies the same `.env`, so without help they share ports, which makes the second `bun dev` fail, and a database, which lets a migration in one break another. Orchestrators differ in what they offer: some run a setup command, some run nothing.

## Decision

- **The repository isolates itself.** `scripts/worktree.ts` runs on `postinstall`, so any tool needs at most one setup command, `bun run setup`, and a plain `git worktree add` followed by `bun install` works too.
- **`.env.local` is the interface.** The script appends a managed block with `APP_ORIGIN`, `SITE_ORIGIN`, `API_ORIGIN` and `DATABASE_URL`, which Vite, Astro, the API and Drizzle already read, so no command needs a wrapper. It is written once and never rewritten, so a developer can edit it.
- **Git is the registry.** The block is marked with the worktree's own Git directory, which survives a move or a branch switch and tells a copied block from the worktree's own. `git worktree list` finds the siblings whose ports are taken. The main checkout is never touched.
- **One Postgres server, one database per worktree,** named after a hash of the Git directory and its creation time: simultaneous setups agree, a deleted block finds its data again, and a new worktree under an old name starts empty. Only a local server is inherited, so setup never copies hosted credentials.
- **`dev`, `db:migrate`, `db:push` and `db:seed` repeat the check with `--strict`,** for installs that skip scripts, and refuse an exported URL that differs from the block, since it would beat the file.

## Alternatives

- **A wrapper command or per-tool scripts** – every orchestrator would need its own adapter, and a plain worktree none.
- **PGlite per worktree** – its socket server failed with two parallel clients.
- **A lock or port registry** – simultaneous setups rarely collide, and a collision makes `bun dev` fail rather than share.

## Consequences

A worktree needs a local Postgres whose role can create databases, also when the main checkout uses a hosted one, and its database outlives it. Anything that reads the four URLs must keep reading `.env.local`, and `.env.development*` must not set them.
