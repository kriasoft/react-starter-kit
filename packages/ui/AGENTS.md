shadcn/ui component library (`radix-vega` style, Tailwind v4). Consumed as `@repo/ui`.

## Scope

- Only generic primitives belong here. If a component imports a route, a query, or the session, it belongs in `apps/app/components/` instead.
- Nothing here imports application or domain code (`apps/`, `packages/db/`). Consumers import `@repo/ui/styles.css` and supply the token values.
- Imports inside this package go through Node subpath imports — `#lib/utils`, `#components/toggle` — declared in `package.json#imports` and mirrored by the `components.json` aliases, so the CLI generates them natively. They resolve against _this_ package from every workspace, so a consumer needs no matching file of its own. Requires `moduleResolution: "bundler"`, which `packages/typescript-config/base.json` already sets.
- `index.ts` exports the top-level primitives in `components/`. Nested files are implementation details, though the `./components/*` export reaches them — promote one deliberately if it should be public.
- `scripts/` is intentionally outside the tsconfig `include`. These are Bun CLI tools, while the library's declaration build uses the browser-only React preset. Including them would require Bun/Node types and emit declarations for tooling. Both commands hit the network and overwrite files, so smoke-test changes on a single component (`bun ui:update button`).

## Adding and Updating Components

- Use `bun ui:add <component>`; don't hand-write files the registry already has. The wrappers take item names only and reject flags — they exist for reusable `registry:ui` primitives and always write to `packages/ui`. Blocks, pages, custom registries, and the read-only flags go to the installed CLI directly: `bun --cwd packages/ui run shadcn add button --dry-run`. Not `bunx shadcn`, which can run another version than the one whose CSS the components import.
- Both run `scripts/postprocess.ts` afterwards: it strips `"use client"`, points `cn` imports at `#lib/utils` and removes the `cn` dependency if the CLI installed it, regenerates `index.ts`, and formats. `index.ts` is generated; add components with the CLI, not by editing it.
- Components import primitives from the unified `radix-ui` package, not the per-primitive `@radix-ui/react-*` ones. The CLI adds whatever a component needs; review and commit the resulting `package.json` and `bun.lock` changes.
- Leave the components as the CLI writes them, or the next update loses the edit. Change a token, pass `className`, or wrap the component in the app.
- `ui:add` asks before it overwrites an installed component that the new one needs. Answer no, or the prompt hangs a script: `yes N | bun ui:add <component>`.
- `bun ui:update` re-fetches every installed component in one `shadcn add` call, overwriting in place. Review `git diff` before committing; local edits are lost. Pass names (`bun ui:update button card`) to narrow it; unknown names are rejected rather than silently added, though a named component still pulls its registry dependencies.
- Registry output is not uniform — read what it generated. Postprocessing is mechanical; API changes still need review. Convert React 18 patterns before committing — no lint rule covers any of these, so they are a review step:
  - `<Context.Provider value={x}>` → `<Context value={x}>`
  - `React.useContext(C)` → `React.use(C)`
  - `React.ElementRef<T>` → `React.ComponentRef<T>` — `ElementRef` is a deprecated alias in `@types/react` 19.
- `components.json` needs `tailwind.config: ""`. That empty string is how the CLI detects Tailwind v4; without it the registry silently serves the v3-era components (`forwardRef`, no `data-slot`) into a v4 project.
- Text inside a component here stays in English. `apps/app` hides it or passes its own (`docs/frontend/i18n.md`).

## Styling

- Every component accepts `className` and passes it through `cn()` last — directly, or via the `className` slot on a `cva` variants call — so callers can override defaults without a specificity fight.
- Use theme tokens (`bg-primary`, `text-muted-foreground`), never raw colors. Each consumer defines the values in its own `styles/globals.css` — `apps/app` and `apps/site` keep separate copies, so a palette change means editing both.
- `styles.css` is what the consumers share and the file the shadcn CLI edits: imports, the font, the `@theme` mapping and the base layer. It must not define token values or the `dark` variant, which would change the site. See `docs/adr/0035-shared-stylesheet.md`.
- Class names must appear as complete literals — Tailwind scans text, so `` `bg-${color}-500` `` produces nothing.
- `styles.css` must `@source` every directory here that holds class names, or those classes are stripped from every build.
- Enter/exit utilities (`animate-in`, `fade-in-0`, `zoom-in-95`, `slide-in-from-*`) come from `tw-animate-css`, and variants such as `data-open:` from `shadcn/tailwind.css`. Tailwind drops class names it does not know and reports nothing, so run `bun update --cwd packages/ui shadcn` before `bun ui:update`. It updates the CLI too.

## Conventions

- Named exports only — no default exports.
- Variants via `class-variance-authority`; export the variants object when another component composes it (see `toggle.tsx` → `toggle-group.tsx`).
- Prefer a Radix primitive over hand-rolled behavior — it brings the ARIA roles and keyboard handling with it. `ToggleGroup type="single"` already renders `role="radiogroup"` with `role="radio"` items and arrow-key navigation, so callers add no keyboard code.
