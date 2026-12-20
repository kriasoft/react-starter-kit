/**
 * @file Gives a linked Git worktree its own ports and database by adding a
 * block to `.env.local`, which every tool here already reads. Runs on
 * `bun install`, `bun dev` and the `db:*` writes; changes nothing once the block
 * exists, or in the main checkout.
 */

import { createHash, randomInt } from "node:crypto";
import {
  existsSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";

import { isLocalDatabase } from "@repo/db/local-database";

const BLOCK = /\s*^# >>> worktree (.+?)\r?\n[\s\S]*?^# <<< worktree\s*/m;

// Git hooks export these for their own repository, which would make another
// checkout look like this one.
const { GIT_DIR, GIT_WORK_TREE, GIT_COMMON_DIR, ...gitEnv } = process.env;

function git(...args: string[]) {
  const { stdout, stderr, success } = Bun.spawnSync(["git", ...args], {
    env: gitEnv,
  });
  if (!success) throw new Error(`git ${args.join(" ")}: ${stderr}`);
  return stdout.toString().trim();
}

function read(...path: string[]) {
  const file = join(...path);
  return existsSync(file) ? readFileSync(file, "utf8") : "";
}

process.chdir(join(import.meta.dir, ".."));

// A linked worktree has a `.git` file. The main checkout has a directory, and a
// source archive nothing: neither needs Git, so neither runs it.
if (!statSync(".git", { throwIfNoEntry: false })?.isFile()) process.exit(0);

// Unique per worktree, and unchanged by `git worktree move` or a new branch.
// A submodule also has a `.git` file, but no common directory of its own.
const gitDir = git("rev-parse", "--absolute-git-dir");
if (gitDir === git("rev-parse", "--path-format=absolute", "--git-common-dir"))
  process.exit(0);

const current = read(".env.local");
const owned = current.match(BLOCK)?.[1] === gitDir;

// Exported values beat every env file, so the tools would ignore the block and
// could migrate someone else's database. Only later commands check:
// `bun install` passes `.env` values to its hooks as if they were exported.
if (process.argv.includes("--strict")) {
  const own = owned ? parseEnv(current) : {};
  const keys = ["APP_ORIGIN", "SITE_ORIGIN", "API_ORIGIN", "DATABASE_URL"];
  const exported = keys.filter(
    (key) => key in process.env && process.env[key] !== own[key],
  );
  if (exported.length) {
    console.error(
      `Unset ${exported.join(", ")}: exported values override this worktree's .env.local.`,
    );
    process.exit(1);
  }
}

// Keep this worktree's block, edits included. One with another Git directory
// was copied in with the file; replace it.
if (owned) process.exit(0);

// Git lists the main checkout first.
const [main, ...linked] = git("worktree", "list", "--porcelain", "-z")
  .split("\0")
  .filter((line) => line.startsWith("worktree "))
  .map((line) => line.slice("worktree ".length));

// Ten ports per worktree, 20000-29999: below the ephemeral ranges and free of
// browser-blocked ports. Setups in the same instant could still pick the same
// ones; `bun dev` then fails rather than sharing, which is not worth a lock.
const siblings = linked
  .map((path) => read(path, ".env.local").match(BLOCK)?.[0])
  .join();
let slot: number;
do slot = 2000 + randomInt(1000);
while (siblings.includes(`:${slot}`));

// Same server as the main checkout, different database. A hosted URL carries
// credentials, so it stays in the main checkout and the default applies.
const server = [read(main, ".env.local"), read(".env")]
  .map((file) => parseEnv(file).DATABASE_URL)
  .find((url) => url && isLocalDatabase(url));
if (!server)
  throw new Error(
    "No local DATABASE_URL in .env or the main checkout's .env.local; worktrees need a local Postgres.",
  );

// Derived, so that simultaneous setups agree and a deleted block finds its data
// again. The creation time tells apart worktrees that reuse a name. The prefix
// is cut to fit Postgres' 63-byte limit, and plain because Bun expands `$`.
const { birthtimeMs } = statSync(gitDir);
const hash = createHash("sha256")
  .update(`${gitDir} ${birthtimeMs}`)
  .digest("hex");
const database = new URL(server);
const prefix = database.pathname.slice(1, 41).replace(/\W/g, "_");
database.pathname = `${prefix}_wt_${hash.slice(0, 16)}`;

const appOrigin = `http://localhost:${slot}0`;
const block = `# >>> worktree ${gitDir}
APP_ORIGIN=${appOrigin}
SITE_ORIGIN=http://localhost:${slot}1
API_ORIGIN=http://127.0.0.1:${slot}2
DATABASE_URL=${database}
# <<< worktree
`;

// Last, because the final assignment of a key wins in Bun, Vite and dotenv.
// Renaming replaces a symlinked `.env.local` instead of writing through it.
const rest = current.replace(BLOCK, "\n").trim();
const temp = `.env.${process.pid}.local`;
writeFileSync(temp, rest ? `${rest}\n\n${block}` : block, {
  mode: 0o600,
  flag: "wx",
});
renameSync(temp, ".env.local");
console.log(
  `Worktree app ${appOrigin}, database ${database.pathname.slice(1)} (bun db:migrate creates it)`,
);
