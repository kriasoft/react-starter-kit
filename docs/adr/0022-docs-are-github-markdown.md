# ADR-0022 The docs are GitHub Markdown, with no site generator

## Context

[reactstarter.com](https://reactstarter.com/docs/getting-started) publishes these docs from its own repository, so a generator here would only be a second renderer of the same files. Every project created from the kit would inherit it, and its extended syntax would show as plain text on GitHub, in editors and to coding agents, which is where people working in a clone read the docs.

## Decision

`docs/` uses only what GitHub renders:

- Links are relative and name the file (`../auth/index.md#rate-limiting`). GitHub resolves a leading `/` to the repository root and does not add `.md`. The website has only the pages in `docs/`, so other files of this repository need a full URL.
- Callouts are alerts (`> [!WARNING]`). GitHub has no custom titles, so a title is a first paragraph in bold; the website turns it back into one.
- Added lines in a code sample are plain code, or a `diff` block where the text does not make them clear.
- `docs/README.md` is the table of contents, because GitHub shows it when someone opens the folder. The website leaves it out.

`bun docs:check` fails on dead links and anchors, and on two ADRs with one number, which Git merges cleanly. It also rejects unknown alerts, `:::` containers and `[!code ++]` line markers, which GitHub shows as text, and local images, which the website cannot publish. It runs in CI.

## Alternatives

- **VitePress** – Vue and a second Vite in every project, for a site nobody deploys.
- **A docs app on the kit's own Astro** – shares the toolchain, but most products need no public docs, and those that do want their own content and design.

## Consequences

- There is no local preview beyond GitHub's and the editor's.
- The website converts this Markdown. Syntax it has not seen before needs a change there too.
- A product that wants a docs site can point any Markdown generator at this folder.
