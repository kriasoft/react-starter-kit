import { spawnSync } from "node:child_process";
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseEnv } from "node:util";

import { afterEach, beforeEach, expect, test } from "vitest";

// The script acts on the checkout it lives in, so each test runs a copy in a
// temporary repository. Node APIs only: `coverage` runs Vitest on Node.
const repo = join(import.meta.dirname, "..");
const LOCAL = "postgres://postgres:postgres@localhost:5432/example";
let dir: string;
let main: string;

function run(cwd: string, command: string[], env = {}) {
  const [file, ...args] = command;
  const { PATH, HOME } = process.env;
  return spawnSync(file!, args, {
    cwd,
    // Personal and system Git settings, such as commit signing, must not apply.
    env: {
      PATH,
      HOME,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      ...env,
    },
    encoding: "utf8",
  });
}

function ok(cwd: string, ...command: string[]) {
  const { status, stderr } = run(cwd, command);
  expect(status, stderr).toBe(0);
}

const setup = (cwd: string) => ok(cwd, "bun", "scripts/worktree.ts");
const file = (cwd: string) => readFileSync(join(cwd, ".env.local"), "utf8");
const env = (cwd: string) => parseEnv(file(cwd));

function addWorktree(name: string) {
  const path = join(dir, name);
  ok(main, "git", "worktree", "add", "--detach", path);
  return path;
}

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "worktree-")));
  main = join(dir, "main");
  cpSync(join(repo, "scripts/worktree.ts"), join(main, "scripts/worktree.ts"));
  // The script imports `@repo/db`; a link keeps the copy resolvable.
  symlinkSync(
    join(repo, "scripts/node_modules"),
    join(main, "scripts/node_modules"),
  );
  writeFileSync(join(main, ".env"), `DATABASE_URL=${LOCAL}\n`);
  ok(main, "git", "init");
  ok(main, "git", "add", ".");
  const author = ["-c", "user.name=test", "-c", "user.email=test@example.com"];
  ok(main, "git", ...author, "commit", "-m", "test");
});

afterEach(() => rmSync(dir, { recursive: true }));

test("leaves the main checkout alone", () => {
  setup(main);
  // As from a Git hook in a linked worktree.
  const a = addWorktree("a");
  const gitDir = join(main, ".git/worktrees/a");
  const hook = run(main, ["bun", "scripts/worktree.ts"], { GIT_DIR: gitDir });
  expect(hook.status, hook.stderr).toBe(0);
  expect(() => file(main)).toThrow("ENOENT");
  expect(() => file(a)).toThrow("ENOENT");
});

test("skips a source archive", () => {
  rmSync(join(main, ".git"), { recursive: true });
  setup(main);
  expect(() => file(main)).toThrow("ENOENT");
});

test("gives each worktree its own ports and database, once", () => {
  const [a, b] = [addWorktree("a b"), addWorktree("ж")];
  setup(a);
  setup(b);
  expect(env(a).APP_ORIGIN).not.toBe(env(b).APP_ORIGIN);
  expect(env(a).DATABASE_URL).not.toBe(env(b).DATABASE_URL);

  const edited = file(a).replace(/^DATABASE_URL=.*/m, 'DATABASE_URL="mine"');
  writeFileSync(join(a, ".env.local"), edited);
  setup(a);
  expect(file(a)).toBe(edited);
});

test("skips ports another worktree uses", () => {
  const [a, b] = [addWorktree("a"), addWorktree("b")];
  // Every slot but 2999.
  const taken = Array.from({ length: 999 }, (_, i) => `PORT=:${2000 + i}0`);
  const block = ["# >>> worktree other", ...taken, "# <<< worktree", ""];
  writeFileSync(join(a, ".env.local"), block.join("\n"));
  setup(b);
  expect(env(b).APP_ORIGIN).toBe("http://localhost:29990");
});

test("a worktree keeps its database when moved or set up again", () => {
  const a = addWorktree("a");
  setup(a);
  const before = file(a);
  const moved = join(dir, "moved");
  ok(main, "git", "worktree", "move", a, moved);
  setup(moved);
  expect(file(moved)).toBe(before);

  rmSync(join(moved, ".env.local"));
  setup(moved);
  expect(env(moved).DATABASE_URL).toBe(parseEnv(before).DATABASE_URL);

  // A new worktree with the same name starts empty.
  ok(main, "git", "worktree", "remove", "--force", moved);
  const recreated = addWorktree("a");
  setup(recreated);
  expect(env(recreated).DATABASE_URL).not.toBe(parseEnv(before).DATABASE_URL);
});

test("replaces a copied block and keeps the other settings", () => {
  const [a, b] = [addWorktree("a"), addWorktree("b")];
  setup(a);
  const copied = `KEY=1\nDATABASE_URL=${LOCAL}\n\n${file(a)}`;
  writeFileSync(join(b, ".env.local"), copied.replaceAll("\n", "\r\n"));
  setup(b);
  expect(file(b).match(/>>> worktree/g)).toHaveLength(1);
  expect(env(b).KEY).toBe("1");
  expect(env(b).DATABASE_URL).not.toBe(env(a).DATABASE_URL);

  // The block comes last, so it beats the line above it.
  const print = ["bun", "-e", "console.log(process.env.DATABASE_URL)"];
  expect(run(b, print).stdout.trim()).toBe(env(b).DATABASE_URL);
});

test("detaches a symlinked file without changing its target", () => {
  const shared = `DATABASE_URL=${LOCAL}\nKEY=1\n`;
  writeFileSync(join(main, ".env.local"), shared);
  const a = addWorktree("a");
  symlinkSync(join(main, ".env.local"), join(a, ".env.local"));
  setup(a);
  expect(file(main)).toBe(shared);
  expect(env(a).KEY).toBe("1");
  expect(env(a).DATABASE_URL).not.toBe(LOCAL);
});

test("inherits a local server but never a hosted one", () => {
  const [a, b] = [addWorktree("a"), addWorktree("b")];
  const inherit = (url: string) =>
    writeFileSync(join(main, ".env.local"), `DATABASE_URL=${url}\n`);

  inherit(`postgres://me:pw@127.0.0.1:5433/my$app${"x".repeat(57)}`);
  setup(a);
  const url = new URL(env(a).DATABASE_URL!);
  expect(url.host).toBe("127.0.0.1:5433");
  expect(url.password).toBe("pw");
  expect(url.pathname).toMatch(/^\/my_appx+_wt_\w{16}$/);
  expect(url.pathname.slice(1).length).toBeLessThanOrEqual(63);

  inherit("postgres://u:secret@db.example.com/app");
  setup(b);
  expect(file(b)).not.toContain("secret");
  expect(env(b).DATABASE_URL).toContain(`${LOCAL}_wt_`);
});

test("--strict refuses an exported URL unless it matches", () => {
  const a = addWorktree("a");
  const strict = ["bun", "--no-env-file", "scripts/worktree.ts", "--strict"];
  const refused = () => {
    const { status, stderr } = run(a, strict, { DATABASE_URL: LOCAL });
    expect(status).not.toBe(0);
    expect(stderr).toContain("Unset DATABASE_URL");
  };
  refused();
  expect(() => file(a)).toThrow("ENOENT");
  ok(a, ...strict);
  refused();
  expect(run(a, strict, env(a)).status).toBe(0);
});
