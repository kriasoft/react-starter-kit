# ADR-0009 Worktrees isolate themselves through `.env.local`

## Context

Agents and orchestrators run several checkouts of the repository at once as linked Git worktrees. Each copies the same `.env`, so without help they share ports, which makes the second `bun dev` fail, and a database, which lets a migration in one break another. Orchestrators differ in what they offer: some run a setup command, some run nothing.

## Decision

- **The repository isolates itself.** `scripts/worktree.ts` runs on `postinstall`, so any tool needs at most one setup command, `bun run setup`, and a plain `git worktree add` followed by `bun install` works too. Production installs run it as well, so what it imports, `@repo/db` and its `pg`, are regular dependencies.
- **`.env.local` is the interface.** The script appends a managed block with `APP_ORIGIN`, `SITE_ORIGIN`, `API_ORIGIN` and `DATABASE_URL`, which Vite, Astro, the API and Drizzle already read, so no command needs a wrapper. It is written once and never rewritten, so a developer can edit it.
- **Git is the registry.** A random ID in the worktree's private Git directory marks the block. Unlike the path, it survives a repository move; unlike the name or the creation time, which some filesystems don't report, it is never reused, so a block restored from a removed worktree is replaced. Ports start at a slot derived from the ID and skip slots that any checkout in `git worktree list` configures. The main checkout is never touched.
- **One Postgres server, one database per worktree,** named after the main database, the worktree and its ID: simultaneous setups agree, a deleted block finds its generated database again while the main database settings are unchanged, and a new worktree under an old name starts empty. Only a local server is inherited, so setup never copies hosted credentials.
- **Setup starts that server if it is missing.** `bun db:migrate`, and so `bun run setup`, starts a Docker container (`packages/db/scripts/local-postgres.ts`), without asking, because agents have no terminal. Only when the connection to the default server in `.env` is refused, and only on this machine's Docker: any other server is the developer's own. The container is named `rsk-postgres` in every project made from the kit. Only one server can have port 5432, so with a name per project, the one that started first would decide which data everyone sees.
- **Every entry point checks with `--strict`:** the root `dev`, each app's `dev` and every development database command that connects, which covers installs that skip scripts, and the API and app again on each restart, which rereads the env files. The check refuses anything that would beat the block and requires its database to be local and keep the worktree's suffix, so the migration permission in `AGENTS.md` cannot reach another checkout's database. Setup refuses a checkout whose Git directory belongs to another worktree, as a copy's does.
- **The worktree drops its own database.** `bun db:drop` runs while the worktree still exists, because the ID that proves which database it owns is deleted with it. Where there is no worktree, the other commands pass the check but this one must refuse, so its script runs the check itself, with `--linked`. Paradev runs it on Archive as well as on Delete, because it does not tell the command which one it is.

## Alternatives

- **A wrapper command or per-tool scripts** – every orchestrator would need its own adapter, and a plain worktree none.
- **PGlite per worktree** – its socket server failed with two parallel clients.
- **A lock or port registry** – would coordinate worktrees set up at the same moment, whose slots can still collide. Each server refuses a taken port, so a collision fails `bun dev` instead of sharing, and is cheaper than a registry to maintain.
- **Docker Compose for the server** – names its project after the directory, so each worktree would start its own server unless the name is pinned, and it adds a file for one container.

## Consequences

Full-stack development in a worktree needs a local Postgres or Docker, also when the main checkout uses a hosted one; creating its database needs `CREATEDB`. A worktree removed without `bun db:drop` leaves its database behind. Projects made from the kit share the server, so two that keep the same database name share the data. Anything that reads the four URLs must keep reading `.env.local`, and no env file loaded after it may set them.
