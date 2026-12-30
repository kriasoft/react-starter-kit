# React Application

Single-page application built with React 19, TanStack Router, shadcn/ui, and Tailwind CSS v4.

[Documentation](https://reactstarter.com/frontend/routing) | [Getting Started](https://reactstarter.com/getting-started/quick-start) | [Deployment](https://reactstarter.com/deployment/)

## Development

| Command         | Purpose                                    |
| --------------- | ------------------------------------------ |
| `bun app:dev`   | Start dev server (<http://localhost:5173>) |
| `bun app:build` | Build for production                       |
| `bun app:test`  | Run the tests                              |

## Structure

```bash
routes/           # File-based routes (TanStack Router)
components/       # Shared app components
locales/          # Text of the app, extracted by `bun i18n:extract`
lib/              # Auth client, tRPC client, theme, utilities
styles/           # Global CSS and theme variables
worker.ts         # Cloudflare Worker that answers paths without a file
```

The route tree in `lib/routeTree.gen.ts` is generated – do not edit it.
