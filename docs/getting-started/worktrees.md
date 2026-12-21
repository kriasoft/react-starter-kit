# Worktrees

A linked Git worktree, created by any tool, is set up with the same commands as the main checkout:

```bash
bun run setup   # bun install && bun db:migrate
bun dev
```

Worktrees run side by side, each with its own ports, sign-in sessions and database. The main checkout keeps its ports and database. Open the `APP_ORIGIN` from the worktree's `.env.local`, not `localhost:5173`.

Worktrees need a local Postgres whose role can create databases (`CREATEDB`), also when the main checkout uses a hosted one, which they never share. See [Set Up the Database](./quick-start.md#set-up-the-database), then run `bun db:migrate` again.

## How It Works

`bun install` runs `scripts/worktree.ts`, which adds a block like this to the worktree's `.env.local`:

```dotenv
# >>> worktree 9ea01c3620587e1a3b4c5d6e7f809abc
APP_ORIGIN=http://localhost:21100
SITE_ORIGIN=http://localhost:21101
API_ORIGIN=http://127.0.0.1:21102
DATABASE_URL=postgres://postgres:postgres@localhost:5432/example_wt_fix_login_9ea01c36
# <<< worktree
```

Each worktree has a random ID in its private Git directory, which keeps it through moves and branch switches and deletes it with the worktree.

- **Ports** come from a ten-port slot in 20000–29999 derived from the ID, or the next one if another checkout's origins use it.
- **The database** is on the same server as the main checkout's local `DATABASE_URL`, or the default in `.env`, named after the main database, the worktree and its ID, such as `example_wt_fix_login_9ea01c36`. `bun db:migrate` creates it.
- **Sessions** stay apart because auth cookies are named after the port.

Stop `bun dev` before editing or deleting the block, since each server restarts on its own. Setup preserves its own block, so you can edit the ports, database server and credentials. The database must stay local and its name must keep the worktree's `_wt_…` suffix. Delete the block, or the file, and the next `bun dev` regenerates the values from the same ID: the same generated database while the main server and database name are unchanged, and ports from the first free slot starting at the ID's slot, usually the same ones. Nothing else is copied from the main checkout: copy or symlink `.env.local` yourself to bring other settings, such as API keys, before setup. Its other lines stay; a symlinked file is replaced by a copy, so its target is not changed.

The root `bun dev`, each app's `dev` (`bun app:dev`, `bun api:dev`, `bun site:dev` or `bun dev` inside `apps/*`), and every development database command that connects repeat the check, so a worktree installed with `--ignore-scripts` still gets its block before anything connects. The app checks at every Vite start and restart, and the API checks at every start and watch restart. A failed check stops the API or prevents a Vite configuration reload from falling back to `.env`. The check refuses a block missing a key or naming a database that is not local or lacks the worktree's suffix, later or exported overrides, and any of its keys in `.env.development`, `.env.development.local` or the env files Bun loads in `packages/db`. Setup also refuses broken or duplicate block markers and copied checkouts whose private Git directory points elsewhere.

## Tools

| Tool | What to do |
| --- | --- |
| Paradev (local workspaces) | Nothing: `.paradev/config.toml` runs setup and offers `bun dev` as a terminal. Have agents wait for setup before they start |
| Codex app | Create a local environment with `bun run setup` as its setup script and `bun dev` as an action, then commit the file it generates |
| Claude Code, Gemini CLI | The agent runs setup, as `AGENTS.md` tells it. Gemini CLI needs its experimental worktrees enabled |
| Other tools, plain Git | Set the tool's setup command to `bun run setup`, or run it yourself |

Gemini CLI loads a trusted project's `.env` into every command it runs, which would beat the worktree's block; `.gemini/settings.json` turns that off with `ignoreLocalEnv`.

## Limits

- **Databases outlive their worktree.** An empty one holds about 8 MB. Each is named after its worktree; drop the ones you no longer need with `dropdb`.
- **A tunnel to a hosted database looks local.** Don't keep one in the main checkout's `.env.local`.
- **Webhooks**, such as `stripe listen --forward-to`, must target the worktree's `APP_ORIGIN`.
- **Google sign-in** needs each redirect URL registered. Test it in the main checkout.
- **Passkeys** are scoped to `localhost`, so the browser also offers ones registered in other worktrees.
- **`bun email:dev`** keeps its fixed port.
- **Setup runs the branch's code**, as `bun install` does. Review a fork's branch before opening it in a tool that sets up automatically.
- **Stop `bun dev` with Ctrl+C** or by closing its terminal. Killing only the `bun dev` process can leave its servers running.
- **This prevents accidents, not access.** An agent running as you can still read the main checkout's `.env.production.local`. Keep production credentials outside the repository.
