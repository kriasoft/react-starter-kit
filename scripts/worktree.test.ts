import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative } from "node:path";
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
  return spawnSync(file, args, {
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

const install = ["bun", "scripts/worktree.ts"];
const setup = (cwd: string) => ok(cwd, ...install);
const strict = ["bun", "--no-env-file", "scripts/worktree.ts", "--strict"];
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
  expect(() => file(main)).toThrow("ENOENT");
});

test("sets up a linked worktree despite Git variables from the main checkout", () => {
  const a = addWorktree("a");
  const hook = run(a, install, {
    GIT_DIR: join(main, ".git"),
    GIT_WORK_TREE: main,
  });
  expect(hook.status, hook.stderr).toBe(0);
  expect(env(a).DATABASE_URL).toContain(`${LOCAL}_wt_a_`);
  expect(() => file(main)).toThrow("ENOENT");
});

test("skips a source archive", () => {
  rmSync(join(main, ".git"), { recursive: true });
  setup(main);
  expect(() => file(main)).toThrow("ENOENT");
});

test("needs no dependencies outside a linked worktree", () => {
  rmSync(join(main, "scripts/node_modules"));
  setup(main);
  rmSync(join(main, ".git"), { recursive: true });
  setup(main);
});

test.each(["file", "symlink"])(
  "refuses a copied checkout with a .git %s",
  (kind) => {
    const a = addWorktree("a");
    setup(a);
    const before = file(a);
    const copy = join(dir, "copy");
    cpSync(a, copy, { recursive: true, verbatimSymlinks: true });
    if (kind === "symlink") {
      rmSync(join(copy, ".git"));
      symlinkSync(join(a, ".git"), join(copy, ".git"));
    }
    const gitDir = join(main, ".git/worktrees/a");
    for (const command of [install, strict]) {
      const { status, stderr } = run(copy, command);
      expect(status).not.toBe(0);
      expect(stderr).toContain(
        `Git records another checkout for ${gitDir}. If you moved this one, run \`git worktree repair\`; if it is a copy, create a new worktree instead.`,
      );
      expect(file(copy)).toBe(before);
    }
    expect(file(a)).toBe(before);
  },
);

test("accepts a relative Git backlink", () => {
  const a = join(dir, "a");
  ok(
    main,
    "git",
    "-c",
    "worktree.useRelativePaths=true",
    "worktree",
    "add",
    "--detach",
    a,
  );
  const gitDir = join(main, ".git/worktrees/a");
  const backlink = join(gitDir, "gitdir");
  // Older Git versions ignore worktree.useRelativePaths.
  if (isAbsolute(readFileSync(backlink, "utf8")))
    writeFileSync(backlink, `${relative(gitDir, join(a, ".git"))}\n`);
  setup(a);
  ok(a, ...strict);
});

test("gives each worktree its own ports and database, once", () => {
  const [a, b] = [addWorktree("a b"), addWorktree("ж")];
  setup(a);
  setup(b);
  expect(env(a).APP_ORIGIN).not.toBe(env(b).APP_ORIGIN);
  expect(env(a).DATABASE_URL).not.toBe(env(b).DATABASE_URL);

  const edited = file(a).replace(
    /^APP_ORIGIN=.*/m,
    "APP_ORIGIN=http://localhost:32000",
  );
  writeFileSync(join(a, ".env.local"), edited);
  ok(a, ...strict);
  expect(file(a)).toBe(edited);
});

test("probes past the main checkout's slot, wrapping at 2999", () => {
  const a = addWorktree("a");
  const id = "000003e7" + "0".repeat(24);
  const start = 2000 + (parseInt(id.slice(0, 8), 16) % 1000);
  writeFileSync(join(main, ".git/worktrees/a/local-env-id"), id);
  writeFileSync(
    join(main, ".env.local"),
    `APP_ORIGIN=http://localhost:${start}0\n`,
  );
  setup(a);
  expect(env(a).APP_ORIGIN).toBe("http://localhost:20000");
  expect(file(a)).toContain(`# >>> worktree ${id}\n`);
  expect(env(a).DATABASE_URL).toBe(`${LOCAL}_wt_a_000003e7`);
});

test("a worktree keeps its block when moved", () => {
  const a = addWorktree("a");
  setup(a);
  const before = file(a);
  const moved = join(dir, "moved");
  ok(main, "git", "worktree", "move", a, moved);
  setup(moved);
  expect(file(moved)).toBe(before);
});

test("deleting the block restores the same ports and database", () => {
  const a = addWorktree("a");
  setup(a);
  const before = file(a);
  rmSync(join(a, ".env.local"));
  setup(a);
  expect(file(a)).toBe(before);
});

test("a recreated worktree gets a new database even with its old block", () => {
  const a = addWorktree("a");
  setup(a);
  const before = file(a);
  ok(main, "git", "worktree", "remove", "--force", a);
  const recreated = addWorktree("a");
  writeFileSync(join(recreated, ".env.local"), before);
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
  expect(file(b)).toContain(
    `KEY=1\r\nDATABASE_URL=${LOCAL}\n\n# >>> worktree `,
  );
  expect(env(b).DATABASE_URL).not.toBe(env(a).DATABASE_URL);

  // The block comes last, so it beats the line above it.
  const print = ["bun", "-e", "console.log(process.env.DATABASE_URL)"];
  expect(run(b, print).stdout.trim()).toBe(env(b).DATABASE_URL);
});

function rejectsBlock(cwd: string, contents: string) {
  writeFileSync(join(cwd, ".env.local"), contents);
  for (const command of [install, strict]) {
    const { status, stderr } = run(cwd, command);
    expect(status).not.toBe(0);
    expect(stderr).toContain(
      ".env.local must hold at most one complete worktree block; remove the extra markers.",
    );
    expect(file(cwd)).toBe(contents);
  }
}

test("refuses an owned block followed by a copied block", () => {
  const [a, b] = [addWorktree("a"), addWorktree("b")];
  setup(a);
  setup(b);
  rejectsBlock(a, file(a) + file(b));
});

test("refuses a copied block with indented markers", () => {
  const [a, b] = [addWorktree("a"), addWorktree("b")];
  setup(a);
  rejectsBlock(b, file(a).replace(/^#/gm, "\u00a0#"));
});

test("preserves edits when the ID has trailing spaces", () => {
  const a = addWorktree("a");
  setup(a);
  const edited = file(a)
    .replace(/^# >>> worktree .+$/m, "$&  ")
    .replace(/^APP_ORIGIN=.*/m, "APP_ORIGIN=http://localhost:32000");
  writeFileSync(join(a, ".env.local"), edited);
  setup(a);
  expect(file(a)).toBe(edited);
  ok(a, ...strict);
  expect(file(a)).toBe(edited);
});

test("refuses a dangling opening marker before provisioning", () => {
  const a = addWorktree("a");
  rejectsBlock(a, "# >>> worktree previous\n");
  expect(() =>
    readFileSync(join(main, ".git/worktrees/a/local-env-id")),
  ).toThrow("ENOENT");
});

test("refuses a closing marker with trailing text", () => {
  const a = addWorktree("a");
  setup(a);
  rejectsBlock(
    a,
    file(a).replace("# <<< worktree\n", "# <<< worktree extra\n"),
  );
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
  expect(url.pathname).toMatch(/^\/my_appx{24}_wt_a_[0-9a-f]{8}$/);

  inherit("postgres://u:secret@db.example.com/app");
  setup(b);
  expect(file(b)).not.toContain("secret");
  expect(env(b).DATABASE_URL).toContain(`${LOCAL}_wt_`);
});

test("names the database after the worktree, in at most 63 bytes", () => {
  const name = (path: string) => new URL(env(path).DATABASE_URL!).pathname;
  writeFileSync(
    join(main, ".env.local"),
    `DATABASE_URL=postgres://me:pw@localhost/My-App${"x".repeat(70)}\n`,
  );
  const worktrees = {
    plain: addWorktree("Fix-Login"),
    // The cut at 20 ends on a separator.
    trimmed: addWorktree(`--Feature-${"y".repeat(10)}-tail`),
    long: addWorktree("z".repeat(80)),
    cyrillic: addWorktree("ж"),
  };
  for (const path of Object.values(worktrees)) setup(path);

  const named = (slug: string) =>
    new RegExp(`^/my_app${"x".repeat(24)}_wt_${slug}[0-9a-f]{8}$`);
  expect(name(worktrees.plain)).toMatch(named("fix_login_"));
  expect(name(worktrees.trimmed)).toMatch(named(`feature_${"y".repeat(10)}_`));
  expect(name(worktrees.long)).toMatch(named(`${"z".repeat(20)}_`));
  expect(name(worktrees.long).slice(1)).toHaveLength(63);
  expect(name(worktrees.cyrillic)).toMatch(named(""));
});

test("--strict refuses an exported URL unless it matches", () => {
  const a = addWorktree("a");
  const refused = () => {
    const { status, stderr } = run(a, strict, {
      DATABASE_URL: LOCAL,
      API_ORIGIN: "http://127.0.0.1:8787",
    });
    expect(status).not.toBe(0);
    expect(stderr.trim().split("\n")).toEqual([
      "API_ORIGIN in the environment differs from the worktree block. Unset it, or restart `bun dev` after editing .env.local.",
      "DATABASE_URL in the environment differs from the worktree block. Unset it, or restart `bun dev` after editing .env.local.",
    ]);
  };
  refused();
  expect(() => file(a)).toThrow("ENOENT");
  ok(a, ...strict);
  refused();
  expect(run(a, strict, env(a)).status).toBe(0);
});

test("--strict refuses a missing DATABASE_URL in the block", () => {
  const a = addWorktree("a");
  setup(a);
  writeFileSync(
    join(a, ".env.local"),
    file(a).replace(/^DATABASE_URL=.*\n/m, ""),
  );
  const { status, stderr } = run(a, strict);
  expect(status).not.toBe(0);
  expect(stderr.trim()).toBe(
    "DATABASE_URL is missing from the worktree block in .env.local.",
  );
});

test.each([
  {
    target: "the main database",
    edit: (url: URL) => {
      url.pathname = "/example";
    },
  },
  {
    target: "a hosted database with the right suffix",
    edit: (url: URL) => {
      url.hostname = "db.example.com";
    },
  },
  {
    target: "a name that Postgres would cut",
    edit: (url: URL) => {
      url.pathname = `/${"x".repeat(50)}${url.pathname.slice("/example".length)}`;
    },
  },
])("--strict refuses $target", ({ edit }) => {
  const a = addWorktree("a");
  setup(a);
  const database = new URL(env(a).DATABASE_URL!);
  const suffix = database.pathname.slice("/example".length);
  edit(database);
  writeFileSync(
    join(a, ".env.local"),
    file(a).replace(/^DATABASE_URL=.*/m, `DATABASE_URL=${database}`),
  );
  const { status, stderr } = run(a, strict);
  expect(status).not.toBe(0);
  expect(stderr.trim()).toBe(
    `DATABASE_URL in the worktree block must name a local database ending in ${suffix}, at most 63 characters long.`,
  );
});

test("--strict accepts edited connection settings with the same suffix", () => {
  const a = addWorktree("a");
  setup(a);
  writeFileSync(join(main, ".env.local"), `DATABASE_URL=${LOCAL}_renamed\n`);
  const database = new URL(env(a).DATABASE_URL!);
  database.hostname = "127.0.0.1";
  database.port = "5433";
  database.username = "dev";
  database.password = "password";
  database.pathname = database.pathname.replace(/^\/example/, "/custom");
  const edited = file(a).replace(
    /^DATABASE_URL=.*/m,
    `DATABASE_URL=${database}`,
  );
  writeFileSync(join(a, ".env.local"), edited);
  ok(a, ...strict);
  expect(file(a)).toBe(edited);
});

test("--strict refuses a value set again after the block", () => {
  const a = addWorktree("a");
  setup(a);
  writeFileSync(join(a, ".env.local"), `${file(a)}DATABASE_URL=${LOCAL}\n`);
  const { status, stderr } = run(a, strict);
  expect(status).not.toBe(0);
  expect(stderr.trim()).toBe(
    "DATABASE_URL is set again after the worktree block in .env.local.",
  );
});

test.each([".env.development", ".env.development.local"])(
  "--strict refuses a managed key in %s",
  (path) => {
    const a = addWorktree("a");
    setup(a);
    writeFileSync(join(a, path), "API_ORIGIN=http://127.0.0.1:8787\n");
    const { status, stderr } = run(a, strict);
    expect(status).not.toBe(0);
    expect(stderr.trim()).toBe(
      `Remove API_ORIGIN from ${path}: it can override the worktree block.`,
    );
  },
);

function writeDatabaseEnv(cwd: string, name: string) {
  mkdirSync(join(cwd, "packages/db"), { recursive: true });
  writeFileSync(join(cwd, "packages/db", name), `DATABASE_URL=${LOCAL}\n`);
}

test.each([".env.local", ".env.production.local"])(
  "--strict refuses DATABASE_URL in packages/db/%s",
  (name) => {
    const a = addWorktree("a");
    setup(a);
    const path = `packages/db/${name}`;
    writeDatabaseEnv(a, name);
    const { status, stderr } = run(a, strict);
    expect(status).not.toBe(0);
    expect(stderr.trim()).toBe(
      `Remove DATABASE_URL from ${path}: it can override the worktree block.`,
    );
  },
);

test("--strict ignores DATABASE_URL in packages/db/.env.example", () => {
  const a = addWorktree("a");
  setup(a);
  writeDatabaseEnv(a, ".env.example");
  ok(a, ...strict);
});

test("--strict follows filesystem case sensitivity for packages/db/.ENV.local", () => {
  const a = addWorktree("a");
  setup(a);
  writeDatabaseEnv(a, ".ENV.local");
  const { status, stderr } = run(a, strict);
  if (existsSync(join(a, "packages/db/.env.local"))) {
    expect(status).not.toBe(0);
    expect(stderr.trim()).toBe(
      "Remove DATABASE_URL from packages/db/.env.local: it can override the worktree block.",
    );
  } else {
    expect(status, stderr).toBe(0);
  }
});

// The script behind `db:drop`, without its package script's check.
function addDropScript(cwd: string) {
  const db = join(cwd, "packages/db");
  mkdirSync(join(db, "scripts"), { recursive: true });
  for (const path of [
    "drizzle.config.ts",
    "scripts/drop-database.ts",
    "scripts/local-database.ts",
  ])
    cpSync(join(repo, "packages/db", path), join(db, path));
  symlinkSync(join(repo, "packages/db/node_modules"), join(db, "node_modules"));
}

// Nothing listens on port 1, so if the script does not refuse, it fails to
// connect and can never drop anything.
const drop = (cwd: string, database: string) =>
  run(cwd, ["bun", "packages/db/scripts/drop-database.ts"], {
    DATABASE_URL: `postgres://localhost:1/${database}`,
  });

test.each([
  ["the main checkout", () => main],
  [
    "a submodule",
    () => {
      const parent = join(dir, "parent");
      ok(dir, "git", "init", parent);
      const allow = ["-c", "protocol.file.allow=always"];
      ok(parent, "git", ...allow, "submodule", "add", main, "sub");
      return join(parent, "sub");
    },
  ],
])("db:drop refuses %s", (_, checkout) => {
  const cwd = checkout();
  addDropScript(cwd);
  const { status, stderr } = drop(cwd, "example_wt_a_00000000");
  expect(status).not.toBe(0);
  expect(stderr).toBe(
    "This is not a linked Git worktree.\nRefusing to drop a database.\n",
  );
});

test("db:drop accepts only the worktree's own database", () => {
  const [a, b] = [addWorktree("a"), addWorktree("b")];
  setup(a);
  setup(b);
  addDropScript(a);
  const [own, other] = [a, b].map((path) =>
    new URL(env(path).DATABASE_URL!).pathname.slice(1),
  ) as [string, string];
  // The URL that `drop` exports, so that only the database can differ.
  writeFileSync(
    join(a, ".env.local"),
    file(a).replace(
      /^DATABASE_URL=.*/m,
      `DATABASE_URL=postgres://localhost:1/${own}`,
    ),
  );
  expect(drop(a, own).stderr).toContain("ECONNREFUSED");
  const { status, stderr } = drop(a, other);
  expect(status).not.toBe(0);
  expect(stderr).toBe(
    "DATABASE_URL in the environment differs from the worktree block. Unset it, or restart `bun dev` after editing .env.local.\nRefusing to drop a database.\n",
  );
});
