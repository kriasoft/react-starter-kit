# Worktrees

A linked Git worktree, created by any tool, is set up with the same commands as the main checkout:

```bash
bun run setup   # bun install && bun db:migrate
bun dev
```

Worktrees run side by side, each with its own ports, sign-in sessions and database. The main checkout keeps its ports and database. Open the `APP_ORIGIN` from the worktree's `.env.local`, not `localhost:5173`.

`bun install` and Vitest need no Postgres server. `bun dev`, the browser tests and the database commands that connect need a local one, also when the main checkout uses a hosted one, which worktrees never share. If the default server isn't running, setup [starts it in Docker](./quick-start.md#set-up-the-database). With your own server, the role needs `CREATEDB` only for `bun db:migrate` to create the worktree's database.

## Bring Your Own Keys

Setup copies no keys from the main checkout's `.env.local`. Add only the ones you need, for example Stripe's. In the worktree's root, run:

```bash
grep '^STRIPE_' "$(git rev-parse --path-format=absolute --git-common-dir)/../.env.local" >> .env.local
```

For more services, list their prefixes: `grep -E '^(STRIPE|OPENAI)_'`. Restart `bun dev` if it is running.

Don't copy the whole file. A `CLOUDFLARE_API_TOKEN` would let the worktree deploy, and with `RESEND_API_KEY` it sends real email and `bun run test:e2e` refuses to run.

Use only Stripe test keys. They turn on [billing](../billing/index.md) and its plan limits, and all worktrees share the one Stripe test account.

To do this for every new worktree, add a personal setup step in your tool. In Paradev, create `.paradev/config.local.toml` in the main checkout. Git ignores it, and its `run` replaces the shared one, so end with `bun run setup`:

```toml
[setup]
run = [
  "(grep '^STRIPE_' \"$SUPERSET_ROOT_PATH/.env.local\" >> .env.local || true)",
  "bun run setup",
]
```

The same steps can link other ignored files your agents need, such as `*.local.md` instructions.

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

Setup writes the block once and keeps it, so you can edit the ports, database server and credentials; the database must stay local and keep its `_wt_…` suffix. Stop `bun dev` first, since each server restarts on its own. Delete the block, or the file, and the next `bun dev` writes it again from the same ID, without your edits: the same generated database while the main server and database name are unchanged, and usually the same ports. Other lines of an existing `.env.local` stay, and a symlink is replaced by a copy, so its target is not changed.

The root `bun dev`, each app's `dev` (`bun app:dev`, `bun api:dev`, `bun site:dev`, or `bun dev` in `apps/*`) and every development database command that connects repeat the check, so a worktree installed with `--ignore-scripts` still gets its block before anything connects. The API checks again on every watch restart and the app on every Vite restart, so neither falls back to `.env` if the block disappears while they run. The check stops on:

- a block missing a key, or naming a database that is not local, lacks the worktree's suffix or has a name over 63 characters
- a later line or an exported variable that overrides the block
- one of its keys in `.env.development` or `.env.development.local`, which Vite and Astro load over `.env.local`, or in the env files Bun loads in `packages/db`

Setup also refuses a file with broken or duplicate markers, and a copied checkout whose Git directory belongs to another worktree.

## Remove a Worktree

Run `bun db:drop` in the worktree first, while it can still prove which database it owns:

```bash
bun db:drop
git worktree remove <path>
```

`bun db:drop` deletes the data without asking and disconnects a running `bun dev`. It drops only this worktree's database and refuses in the main checkout. Running it again does no harm, and `bun db:migrate` creates an empty database again.

Paradev runs it for local workspaces when you archive or delete one.

> [!WARNING]
> Archive drops the database too, so restoring the workspace does not bring its data back.

- **Restore** runs setup again, which creates and migrates a new database. Run `bun db:seed` if you need the seed data.
- **If it fails**, for example because Postgres is down, you can still delete the workspace, but its database stays.
- **To keep databases**, turn this off for yourself with `run = []` under `[archive.local]` in `.paradev/config.local.toml` in the main checkout.

## Tools

| Tool | What to do |
| --- | --- |
| Paradev (local workspaces) | Nothing: `.paradev/config.toml` runs setup, offers `bun dev` as a terminal and [drops the database](#remove-a-worktree) on Archive and Delete. Have agents wait for setup before they start |
| Codex app | Create a local environment with `bun run setup` as its setup script and `bun dev` as an action, then commit the file it generates |
| Claude Code, Gemini CLI | The agent runs setup, as `AGENTS.md` tells it. Gemini CLI needs worktrees enabled in its settings |
| Other tools, plain Git | Set the tool's setup command to `bun run setup`, or run it yourself |

Gemini CLI loads a trusted project's `.env` into every command it runs, which would beat the worktree's block; `.gemini/settings.json` turns that off with `ignoreLocalEnv`.

## Limits

- **Worktrees inside the repository** belong in a folder Git ignores, as `.claude/worktrees/` and `.gemini/worktrees/` are. Otherwise the main checkout's `bun lint` and `bun run format` reach into them.
- **A worktree removed without `bun db:drop` leaves its database behind.** An empty one holds about 8 MB. Each is named after its worktree; drop it with `dropdb`.
- **A copy of the whole repository**, worktrees included, shares their IDs if Git links them by relative paths (`worktree.useRelativePaths`). Both copies then use the same databases, and `bun db:drop` in one drops the other's.
- **A tunnel or proxy to a hosted database can look local**, over a `localhost` port or a socket. Don't keep its URL in the main checkout's `.env.local`.
- **Webhooks**, such as `stripe listen --forward-to`, must target the worktree's `APP_ORIGIN`.
- **Google sign-in** needs each redirect URL registered. Test it in the main checkout.
- **Passkeys** are scoped to `localhost`, so the browser also offers ones registered in other worktrees.
- **`bun email:dev`** keeps its fixed port.
- **Setup runs the branch's code**, as `bun install` does. Review a fork's branch before opening it in a tool that sets up automatically.
- **Stop `bun dev` with Ctrl+C** or by closing its terminal. Killing only the `bun dev` process can leave its servers running.
- **This prevents accidents, not access.** An agent running as you can still read the main checkout's `.env.production.local`. Keep production credentials outside the repository.
