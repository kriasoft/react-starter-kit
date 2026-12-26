# Testing

The project uses [Vitest](https://vitest.dev/) for API, database, frontend, edge router and repository script tests. Five test projects run from a single root config – frontend tests in [Happy DOM](https://github.com/capricorn86/happy-dom), the others in Node.

Vitest's database-backed tests run against PGlite in-process, with no server to start. `bun install && bun run test` works on a fresh clone. The browser tests below need Postgres.

## Configuration

The root config defines the projects:

```ts
// vitest.config.ts
export default defineConfig({
  cacheDir: "./.cache/vite",
  test: {
    projects: ["apps/api", "apps/app", "apps/site", "packages/db", "scripts"],
  },
});
```

`apps/api`, `apps/site` and `packages/db` have their own `vitest.config.ts`; `apps/app` uses an inline `test` block in `vite.config.ts`; `scripts` uses the defaults:

| Project       | Environment    | Setup file        |
| ------------- | -------------- | ----------------- |
| `apps/api`    | Node (default) | –                 |
| `apps/site`   | Node (default) | –                 |
| `packages/db` | Node (default) | –                 |
| `scripts`     | Node (default) | –                 |
| `apps/app`    | `happy-dom`    | `vitest.setup.ts` |

The app setup file registers [jest-dom](https://github.com/testing-library/jest-dom) matchers like `toBeInTheDocument()`:

```ts
// apps/app/vitest.setup.ts
import "@testing-library/jest-dom/vitest";
```

## Running Tests

From the repository root:

| Command                            | Purpose                      |
| ---------------------------------- | ---------------------------- |
| `bun run test`                     | All projects, watch mode     |
| `bun run test --run`               | Single run (no watch)        |
| `bun run test --project @repo/api` | API tests only               |
| `bun run test --project @repo/app` | Frontend tests only          |
| `bun run test --project @repo/db`  | Schema tests only            |
| `bun run test billing`             | Filter by filename           |
| `bun run coverage`                 | Coverage report (single run) |

Coverage uses the [V8 provider](https://vitest.dev/guide/coverage), printing a table and writing HTML to gitignored `coverage/`. The totals count every source file matched by `coverage.include`, not only the ones a test imported, so an untested module pulls the number down instead of disappearing from it.

> [!WARNING]
> Use `bun run test`, not `bun test`. The latter invokes Bun's test runner instead of the root Vitest script, so it ignores the Happy DOM environment and `vitest.setup.ts`; DOM-dependent frontend tests fail with `document is not defined`. The `bun api:test` and `bun app:test` shorthands are safe because both names resolve to package scripts.
>
> The script itself is `bun --bun vitest` – still Vitest, with `--bun` only choosing the faster runtime to run it on. `bun run coverage` is the exception and runs on Node, because merging v8 coverage for this suite overflows Bun's stack.
>
> Only the root, `apps/api`, `apps/app` and `packages/db` define a `test` script. In a workspace that does not, `bun run test` may resolve a system command named `test` instead of reporting a missing script.

## File Conventions

- Test files live next to the code they test – `billing.ts` → `billing.test.ts`
- Import everything from `vitest`, not globals:

```ts
import { describe, expect, it, vi } from "vitest";
```

## Database Tests

Use `@repo/db/testing` when behavior depends on query scoping, migrations, or database constraints:

```ts
import { createTestDatabase } from "@repo/db/testing";

const { db, reset, close } = await createTestDatabase();

afterAll(close);
beforeEach(reset);
```

`createTestDatabase()` boots [PGlite](https://pglite.dev/) – Postgres compiled to WebAssembly – and applies the committed migrations from `packages/db/migrations`. Migrations, constraints and queries execute in a Postgres engine rather than against a mock, with no container to start and no service to configure in CI.

`db` is typed as `Database`, the same driver-agnostic client production code receives – so a test cannot depend on an API the code under test does not have.

Each call returns its own in-memory instance, so test files never see one another's rows. Create it once per file and call `reset()` – a `truncate` across every table in the schema – between tests.

Because it applies migrations rather than pushing the schema, a migration that will not apply fails here instead of on deploy. `packages/db/migrations.test.ts` fails when the schema has a change without a migration. It compares the schema with the latest snapshot, not with the migrated tables, so a mistake in SQL you wrote yourself passes unless a test exercises it.

> [!TIP]
> **Why not mock `db.query`?**
>
> A mocked `findFirst` proves which lookups a procedure runs and what it does with the rows it gets back, but not that those were the right rows. For example, `billing.subscription` reads an organization's plan only after matching `member(organizationId, userId)`. Against a mock that check can pass even if the lookup forgets the user; against the test database it fails.

Writes go through Drizzle, so `$defaultFn` fills in prefixed IDs and `.returning()` hands back what the database actually stored:

```ts
// packages/db/schema/index.test.ts
const [org] = await db
  .insert(organization)
  .values({ name: "Acme", slug: "acme" })
  .returning();

expect(org.id).toMatch(/^org_[a-z0-9]{16}$/);
```

Constraint violations surface as a Drizzle error wrapping the Postgres one. Assert on the constraint name so the test says which rule it depends on:

```ts
await expect(db.insert(member).values(values)).rejects.toMatchObject({
  cause: { constraint: "member_user_org_unique" },
});
```

> [!WARNING]
> **What PGlite does not cover**
>
> PGlite is one connection in one process, built with its own locale and extension set. It does not model multi-connection concurrency or advisory locks, the node-postgres and Hyperdrive path in front of the deployed database, ICU collation ordering, extensions, or behaviour specific to Neon's Postgres version. Those belong to a deployed environment.
>
> For the Postgres features these tests do exercise – schema, constraints, query scoping – it is high-fidelity in a way no mock can be.

## Testing tRPC Procedures

Use `createCallerFactory` to invoke procedures directly without HTTP. When the procedure's behavior depends on query results, build its context around the test database:

```ts
// apps/api/routers/billing.test.ts
import { member, organization, user } from "@repo/db";
import { createTestDatabase } from "@repo/db/testing";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { TRPCContext } from "../lib/context";
import { createCallerFactory } from "../lib/trpc";
import { billingRouter } from "./billing";

const createCaller = createCallerFactory(billingRouter);
const { db, reset, close } = await createTestDatabase();

afterAll(close);
beforeEach(reset);

async function insertUser(email = "test@example.com") {
  const [row] = await db
    .insert(user)
    .values({ name: "Test User", email, emailVerified: true })
    .returning();

  return row.id;
}

async function insertOrganization(ownerId: string) {
  const [row] = await db
    .insert(organization)
    .values({ name: "Acme", slug: "acme" })
    .returning();
  await db
    .insert(member)
    .values({ organizationId: row.id, userId: ownerId, role: "owner" });

  return row.id;
}

function testCtx(userId: string) {
  const ctx: TRPCContext = {
    req: new Request("http://localhost"),
    info: {} as TRPCContext["info"],
    session: {
      id: "ses_test",
      createdAt: new Date(),
      updatedAt: new Date(),
      userId,
      expiresAt: new Date(Date.now() + 60_000),
      token: "token",
      activeOrganizationId: undefined,
    },
    user: {
      id: userId,
      createdAt: new Date(),
      updatedAt: new Date(),
      email: "test@example.com",
      emailVerified: true,
      name: "Test User",
    },
    db,
    env: {
      STRIPE_SECRET_KEY: "sk_test",
      STRIPE_WEBHOOK_SECRET: "whsec_test",
      STRIPE_STARTER_PRICE_ID: "price_starter",
      STRIPE_PRO_PRICE_ID: "price_pro",
    } as TRPCContext["env"],
  };

  return ctx;
}

describe("billing.subscription", () => {
  it("returns free plan defaults when no subscription exists", async () => {
    const userId = await insertUser();
    const organizationId = await insertOrganization(userId);

    await expect(
      createCaller(testCtx(userId)).subscription({ organizationId }),
    ).resolves.toMatchObject({ plan: "free", subscription: null });
  });
});
```

Key points:

- `createCallerFactory(router)` from `lib/trpc` – calls procedures in-process with the same tRPC configuration and no network layer
- external dependencies still use focused fakes or mocks; the example supplies only the environment variables the procedure reads

## Testing Utility Functions

Pure functions need no mocking – just import and assert:

```ts
// apps/app/lib/errors.test.ts
import { describe, expect, it } from "vitest";
import { getErrorMessage, isUnauthenticatedError } from "./errors";

describe("getErrorMessage", () => {
  it("extracts message from Error instances", () => {
    expect(getErrorMessage(new Error("Something broke"))).toBe(
      "Something broke",
    );
  });

  it("returns fallback for unknown shapes", () => {
    expect(getErrorMessage(null)).toBe("An unexpected error occurred");
  });
});
```

## Testing Query Options

Test TanStack Query option factories by inspecting query keys. Use a real `QueryClient` with retries disabled to test cache helpers:

```ts
// apps/app/lib/queries/session.test.ts
import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { getCachedSession, sessionQueryKey } from "./session";

function createQueryClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
}

describe("getCachedSession", () => {
  it("returns cached session data", () => {
    const queryClient = createQueryClient();
    const sessionData = { user: { id: "user-1" }, session: { id: "s-1" } };
    queryClient.setQueryData(sessionQueryKey, sessionData);
    expect(getCachedSession(queryClient)).toEqual(sessionData);
  });

  it("returns undefined when nothing is cached", () => {
    expect(getCachedSession(createQueryClient())).toBeUndefined();
  });
});
```

## Testing React Components

The app project includes [React Testing Library](https://testing-library.com/docs/react-testing-library/intro/) with Happy DOM. Components render in a simulated DOM:

```ts
// apps/app/components/example.test.tsx
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { MyComponent } from "./my-component";

describe("MyComponent", () => {
  it("renders the label", () => {
    render(<MyComponent label="Hello" />);
    expect(screen.getByText("Hello")).toBeInTheDocument();
  });

  it("calls onClick when button is pressed", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(<MyComponent label="Click me" onClick={onClick} />);
    await user.click(screen.getByRole("button"));
    expect(onClick).toHaveBeenCalledOnce();
  });
});
```

> [!TIP]
> Use `userEvent` over `fireEvent` for user interactions – it simulates real browser behavior (focus, keyboard events, pointer events) rather than dispatching synthetic events.

## Mocking

### Function mocks

```ts
const fn = vi.fn();
fn.mockReturnValue(42);
fn.mockResolvedValue({ data: "ok" }); // async
fn.mockImplementation((x) => x + 1);
```

### Partial object mocks

Cast partial mocks when you only need a subset of a typed interface:

```ts
const env = { STRIPE_SECRET_KEY: "sk_test" } as TRPCContext["env"];
```

Mock third-party SDKs and anything that leaves the process. Use the [test database](#database-tests) when the behavior under test depends on SQL semantics or query scoping.

### Module mocks

```ts
vi.mock(import("./some-module.js"), () => ({
  myFunction: vi.fn().mockReturnValue("mocked"),
}));
```

For partial module mocks that keep the original implementation:

```ts
vi.mock(import("./some-module.js"), async (importOriginal) => {
  const mod = await importOriginal();
  return { ...mod, myFunction: vi.fn() };
});
```

> [!WARNING]
> Module mocks are hoisted – they run before imports regardless of where you write them. A factory that closes over a normal `const` throws `Cannot access '...' before initialization`. Declare the shared mock with `vi.hoisted()` so it is lifted too:
>
> ```ts
> const { signOut } = vi.hoisted(() => ({ signOut: vi.fn() }));
>
> vi.mock(import("../auth"), () => ({
>   auth: { signOut } as unknown as AuthModule["auth"],
> }));
> ```
>
> See [Vitest mocking docs](https://vitest.dev/guide/mocking) for details.

## Browser Tests

[Playwright](https://playwright.dev/) covers the main path through the real app, API and database: signup, creating an organization, accepting an invitation, two tabs in different organizations, the sidebar by keyboard, and renaming and deleting an organization.

```bash
bun --cwd apps/app run playwright install chromium # Once, and after a Playwright update
bun run test:e2e                                  # Needs the migrated database from bun run setup
```

The command uses a POSIX shell, so it runs on macOS and Linux, and one run at a time per worktree.

The run starts the API and app that `bun dev` starts, because the tests read one-time codes and the links in invitation emails from their output, in `.cache/e2e/dev.log`. If a server is already on the origin, the run refuses to start: stop your own `bun dev` first. Billing is off during the run, even with `STRIPE_*` variables set, so that neither a plan's limits nor Stripe can affect the tests.

It refuses a database that is not local, an origin that is not loopback, and a `RESEND_API_KEY` that is set, so the test addresses never get real mail. Every run leaves its users there, under new names, and a failed one also its organizations.

The tests run in order and share state, so run the whole file, not one test. The tests are in `apps/app/e2e/`, named `*.e2e.ts` so that Vitest skips them. The `e2e` job in `.github/workflows/ci.yml` runs them on a Postgres service of its own. On failure it prints the server log with the code lines removed, and uploads `.cache/e2e/results`: screenshots and page snapshots of the failing tests. It never uploads the server log, which holds the one-time codes.

## Where Tests Live

```
apps/
├── api/
│   ├── lib/
│   │   └── auth.test.ts             # auth configuration
│   └── routers/
│       └── billing.test.ts          # tRPC procedure tests
└── app/
    ├── e2e/
    │   ├── dev-log.ts               # reads one-time codes from the development server log
    │   └── main-path.e2e.ts         # browser flows, run by bun run test:e2e
    └── lib/
        ├── errors.test.ts           # utility function tests
        └── queries/
            ├── billing.test.ts      # query option tests
            └── session.test.ts      # guards, cache helpers, sign-out mutation
packages/db/
└── schema/
    └── index.test.ts                # cascades, unique constraints, ID prefixes
```

Place Vitest files next to the source they test. No separate `__tests__` directories.
