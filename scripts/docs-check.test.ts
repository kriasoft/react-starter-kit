import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, beforeEach, expect, test } from "vitest";

// In a subprocess: the script needs Bun, and `coverage` runs Vitest on Node.
const script = join(import.meta.dirname, "docs-check.ts");
let dir: string;

function check(files: Record<string, string>) {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  const { status, stderr } = spawnSync("bun", [script, dir], {
    encoding: "utf8",
  });
  return { status, problems: stderr.trim().split("\n").filter(Boolean) };
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "docs-"));
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

test("accepts links that work on GitHub", () => {
  const result = check({
    "README.md": "[ADRs](./adr/)",
    "adr/0001-first.md": "# ADR-0001 First",
    "auth/index.md":
      "# Auth\n\n[a](../email.md#a--b_c) [b](#auth) [c](https://x.dev) [d]([SOME_URL])",
    "email.md": "# Email\n\n## A – `b_c`\n\n```md\n[x](/nope)\n```",
    "notes.local.md": "[x](/nope)",
  });
  expect(result).toEqual({ status: 0, problems: [] });
});

test("reports links that break on GitHub", () => {
  const { status, problems } = check({
    "README.md": "[gone](./gone/)",
    "auth/index.md": "# Auth",
    "email.md":
      "[a](/auth/index.md) [b](./auth) [c](./auth/) [d](./gone.md) [e](./auth/index.md#gone) [f](./auth/index.md#100%)",
  });
  expect(status).toBe(1);
  expect(problems).toEqual([
    expect.stringContaining('README.md: "./gone/" is not a page'),
    expect.stringContaining('"/auth/index.md" must be relative'),
    expect.stringContaining('"./auth" is not a page'),
    expect.stringContaining('"./auth/" is not a page'),
    expect.stringContaining('"./gone.md" is not a page'),
    expect.stringContaining('"./auth/index.md#gone" names a missing heading'),
    'email.md: "./auth/index.md#100%" has a malformed % escape',
  ]);
});

test("reports local images, which the website cannot publish", () => {
  const { status, problems } = check({
    "a.md": "# A\n\n![x](./x.png) [![y](https://x.dev/y.png)](https://x.dev)",
  });
  expect(status).toBe(1);
  expect(problems).toEqual([
    expect.stringContaining('a.md: "./x.png" must be a full URL'),
  ]);
});

test("reports containers, which GitHub shows as text", () => {
  const { status, problems } = check({
    "a.md": "# A\n\n::: warning Title\n\nText\n\n:::",
    "b.md": "# B\n\n- Item\n  ::: tip\n  Text\n\n  ```md\n  ::: tip\n  ```",
    "tight.md": "# B\n\n- Item\n  ::: tip\n- Item",
    "c.md": "# C\n\n> [!TIP]\n> Text\n\n| A |\n| - |\n| B |\n\n:::",
    "code.md": "# C\n\n`::: tip` is code.\n\n```md\n::: tip\n```",
  });
  expect(status).toBe(1);
  expect(problems).toEqual([
    expect.stringContaining('a.md: "::: warning Title" shows as text'),
    expect.stringContaining('a.md: ":::" shows as text'),
    expect.stringContaining('b.md: "::: tip" shows as text'),
    expect.stringContaining('c.md: ":::" shows as text'),
    expect.stringContaining('tight.md: "::: tip" shows as text'),
  ]);
});

test("reports alerts that GitHub does not have", () => {
  const { status, problems } = check({
    "a.md": "# A\n\n> [!INFO]\n> Text",
    "b.md": "# B\n\n> [!WARNING] Title\n> Text",
    "c.md":
      "# C\n\n> [!NOTE]\n> Text\n\n> [!TIP]\n>\n> Text\n\n> Quote\n\n> `[!INFO]` in code",
  });
  expect(status).toBe(1);
  expect(problems).toEqual([
    expect.stringContaining('a.md: "[!INFO]" is not a GitHub alert'),
    expect.stringContaining('b.md: "[!WARNING] Title" is not a GitHub alert'),
  ]);
});

test("reports line markers in code, which GitHub shows as text", () => {
  const { status, problems } = check({
    "a.md": "# A\n\n```ts\nadded(); // [!code ++]\n```",
    "b.md": "# B\n\n`[!code ++]` is a marker.\n\n```diff\n+added();\n```",
  });
  expect(status).toBe(1);
  expect(problems).toEqual([
    expect.stringContaining('a.md: remove "[!code ++]"'),
  ]);
});

test("reports misnumbered ADRs", () => {
  const { status, problems } = check({
    "adr/0001-first.md": "# ADR-0001 First",
    "adr/0001-second.md": "# ADR-0001 Second",
    "adr/0002-third.md": "# ADR-0003 Third",
    "adr/fourth.md": "# Fourth",
    "adr/template.md": "# ADR-NNNN State the decision",
  });
  expect(status).toBe(1);
  expect(problems).toEqual([
    "adr/0001-second.md: ADR-0001 is taken by adr/0001-first.md",
    'adr/0002-third.md: start with "# ADR-0002 <the decision>"',
    "adr/fourth.md: name it NNNN-short-topic.md",
  ]);
});
