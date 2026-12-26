/**
 * Fails on what a reader of `docs/` would trip over and Git merges cleanly:
 * links that do not resolve on GitHub, `:::` containers and `[!code ++]` line
 * markers, which it shows as text, local images, which the website cannot
 * publish, and misnumbered ADRs. See
 * docs/adr/0022-docs-are-github-markdown.md.
 *
 *   bun scripts/docs-check.ts [docs]
 */

import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import GitHubSlugger from "github-slugger";

/** Another site, not a file in this repository. */
const REMOTE = /^([a-z][a-z0-9+.-]*:|\/\/)/i;

const root = resolve(process.argv[2] ?? join(import.meta.dirname, "../docs"));
const problems: string[] = [];
const pages = new Map<string, { ids: Set<string>; links: string[] }>();
const adrs = new Map<string, string>();

for (const name of [...new Bun.Glob("**/*.md").scanSync(root)].sort()) {
  // Gitignored notes: CI never sees them.
  if (name.endsWith(".local.md")) continue;

  const source = await Bun.file(join(root, name)).text();
  const slugger = new GitHubSlugger();
  const ids = new Set<string>();
  const links: string[] = [];
  // Parsed, so that links, headings and containers in code samples do not count.
  const text = Bun.markdown.render(source, {
    code: (text) => {
      const marker = /\[!code\b[^\]\n]*\]/.exec(text)?.[0];
      if (marker) {
        problems.push(
          `${name}: remove "${marker}" from the code, or use a "diff" block`,
        );
      }
      return "";
    },
    // Keeps `:::` in inline code apart from a container.
    codespan: (text) => `\`${text}\``,
    // Each block ends its line, for the marker search below.
    paragraph: (text) => `${text}\n`,
    table: (text) => `${text}\n`,
    listItem: (text) => `${text}\n`,
    blockquote: (text) => {
      const alert = /^\s*(\[!\w+\].*)/.exec(text)?.[1];
      if (
        alert &&
        !/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*$/i.test(alert)
      ) {
        problems.push(
          `${name}: "${alert}" is not a GitHub alert, such as "[!NOTE]" on its own line`,
        );
      }
      return text;
    },
    heading: (text) => {
      ids.add(slugger.slug(text));
      return `${text}\n`;
    },
    image: (alt, { src }) => {
      if (!REMOTE.test(src)) {
        problems.push(
          `${name}: "${src}" must be a full URL: the website publishes no local images`,
        );
      }
      return alt;
    },
    link: (text, { href }) => {
      links.push(href);
      return text;
    },
  });
  pages.set(join(root, name), { ids, links });

  // Closing markers too: one left behind fails the website build.
  for (const [marker] of text.matchAll(/^:::+ *([a-z].*)?$/gm)) {
    problems.push(
      `${name}: "${marker}" shows as text; use an alert, such as "> [!NOTE]"`,
    );
  }

  if (name.startsWith("adr/") && name !== "adr/template.md") {
    const id = /^adr\/(\d{4})-[a-z0-9-]+\.md$/.exec(name)?.[1];
    if (!id) {
      problems.push(`${name}: name it NNNN-short-topic.md`);
      continue;
    }
    if (adrs.has(id)) {
      problems.push(`${name}: ADR-${id} is taken by ${adrs.get(id)}`);
    }
    adrs.set(id, name);
    if (!new RegExp(`^# ADR-${id} +\\S`).test(source)) {
      problems.push(`${name}: start with "# ADR-${id} <the decision>"`);
    }
  }
}

if (!pages.size) problems.push(`no Markdown files in ${root}`);

for (const [file, { links }] of pages) {
  for (const href of links) {
    // The second is a `[SOME_URL]` placeholder, as the website recognizes it.
    if (REMOTE.test(href) || /^\[[A-Z_]+_URL\]$/.test(href)) continue;

    const fail = (problem: string) =>
      problems.push(`${file.slice(root.length + 1)}: "${href}" ${problem}`);
    let path: string, id: string | undefined;
    try {
      [path, id] = href.split("#", 2).map(decodeURIComponent);
    } catch {
      fail("has a malformed % escape");
      continue;
    }
    if (path.startsWith("/")) {
      fail("must be relative: GitHub resolves / to the repository root");
      continue;
    }
    const target = path ? join(dirname(file), path) : file;
    const page = pages.get(target);
    if (page) {
      if (id && !page.ids.has(id)) fail("names a missing heading");
    } else if (file !== join(root, "README.md") || !existsSync(target)) {
      // Only the table of contents, which the website leaves out, may link to
      // a folder or to a file outside `docs/`: neither has a page there.
      fail(
        "is not a page in docs/ (name the .md file; outside docs/, use a full URL)",
      );
    }
  }
}

if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(`Docs OK: ${pages.size} pages`);
