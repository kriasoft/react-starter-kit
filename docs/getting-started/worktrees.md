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
# >>> worktree /path/to/repo/.git/worktrees/fix-login
APP_ORIGIN=http://localhost:21550
SITE_ORIGIN=http://localhost:21551
API_ORIGIN=http://127.0.0.1:21552
DATABASE_URL=postgres://postgres:postgres@localhost:5432/example_wt_9ea01c3620587e1a
# <<< worktree
```

- **Ports** are picked at random from 20000–29999, ten per worktree, skipping those another worktree's block already uses.
- **The database** is on the same server as the main checkout's local `DATABASE_URL`, or the default in `.env`, with `_wt_` and a hash of the worktree in its name. `bun db:migrate` creates it.
- **Sessions** stay apart because auth cookies are named after the port.

The block is written once and never rewritten. Edit a line to use something else, such as a port that another program has taken. Delete the block, or the file, and the next `bun dev` picks new ports but finds the same database. Nothing else is copied from the main checkout: copy or symlink `.env.local` yourself to bring other settings, such as API keys, before setup. Its other lines stay; a symlinked file is replaced by a copy, so its target is not changed.

`bun dev`, `bun db:migrate`, `bun db:push` and `bun db:seed` repeat the check, so a worktree installed with `--ignore-scripts` still gets its block before anything connects. They also stop if `APP_ORIGIN`, `SITE_ORIGIN`, `API_ORIGIN` or `DATABASE_URL` is exported in the shell with a different value, because an exported value beats the file and could point at the main checkout's database.

## Tools

| Tool | What to do |
| --- | --- |
| Paradev (local workspaces) | Nothing: `.paradev/config.toml` runs setup and offers `bun dev` as a terminal. Have agents wait for setup before they start |
| Codex app | Create a local environment with `bun run setup` as its setup script and `bun dev` as an action, then commit the file it generates |
| Claude Code, Gemini CLI | The agent runs setup, as `AGENTS.md` tells it. Gemini CLI needs its experimental worktrees enabled |
| Other tools, plain Git | Set the tool's setup command to `bun run setup`, or run it yourself |

Gemini CLI loads a trusted project's `.env` into every command it runs, which would beat the worktree's block; `.gemini/settings.json` turns that off with `ignoreLocalEnv`.

## Limits

- **Databases outlive their worktree.** An empty one holds about 8 MB. They are on the main checkout's local server, with `_wt_` in their names; drop the ones no worktree's `.env.local` names with `dropdb`.
- **Moving the whole repository** gives its worktrees new ports and databases.
- **A tunnel to a hosted database looks local.** Don't keep one in the main checkout's `.env.local`.
- **Vite also reads `.env.development` and `.env.development.local`**, which beat `.env.local`. Don't set the four URLs there.
- **Webhooks**, such as `stripe listen --forward-to`, must target the worktree's `APP_ORIGIN`.
- **Google sign-in** needs each redirect URL registered. Test it in the main checkout.
- **Passkeys** are scoped to `localhost`, so the browser also offers ones registered in other worktrees.
- **`bun email:dev`** keeps its fixed port.
- **Setup runs the branch's code**, as `bun install` does. Review a fork's branch before opening it in a tool that sets up automatically.
- **Stop `bun dev` with Ctrl+C** or by closing its terminal. Killing only the `bun dev` process can leave its servers running.
- **This prevents accidents, not access.** An agent running as you can still read the main checkout's `.env.production.local`. Keep production credentials outside the repository.
