# UI Components

Shared UI component library built on shadcn/ui (Vega style), Radix UI, and Tailwind CSS v4.

[Documentation](https://reactstarter.com/frontend/ui)

## Usage

```typescript
import { Button, Card, Input, cn } from "@repo/ui";
```

## Commands

| Command                  | Purpose                       |
| ------------------------ | ----------------------------- |
| `bun ui:add <component>` | Add a shadcn/ui component     |
| `bun ui:update`          | Re-fetch installed components |

See [AGENTS.md](./AGENTS.md) for the conventions these commands assume.

## Structure

```bash
components/       # shadcn/ui components
lib/              # Utilities (cn function)
styles.css        # Shared by the apps, edited by the shadcn CLI
scripts/          # ui:add / ui:update and their postprocessing
index.ts          # Generated barrel export
```

Apps import `@repo/ui/styles.css` and define the token values, as [apps/app/styles/globals.css](../../apps/app/styles/globals.css) does.
