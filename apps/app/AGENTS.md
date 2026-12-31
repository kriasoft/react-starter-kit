Client-side SPA – no SSR. All rendering happens in the browser.

## Routing

- File-based routing in `routes/`. `lib/routeTree.gen.ts` is auto-generated – never edit it.
- Route groups: `(app)/` = pages in the shell, guarded for a session and at least one organization. Pages of an organization go in `(app)/$organizationSlug/`, so put new pages there; `(setup)/` = session only (onboarding, invitations); `(auth)/` = public. Parentheses don't affect URLs.
- A new top-level path also goes in `APP_PATHS` in `apps/site/worker.ts`, or it 404s on direct load in production, and in `RESERVED_SLUGS` in `packages/shared/organization-slug.ts`. `lib/edge-routing.test.ts` checks both.
- `route.tsx` in a group = layout with shared `beforeLoad`; individual files for pages.

## Authentication

- Session state via `useSessionQuery()` from `lib/queries/session.ts`. NEVER use `auth.useSession()` – one TanStack Query cache keeps components and route guards consistent.
- Guards go in `beforeLoad`, not in components, and live in `lib/guards.ts`. They are cache-first, and only fresh data denies entry for a missing organization. A failed request shows `RouteError`, never onboarding. The exception is `redirectSignedInUser()` of login and signup, which then shows the form.
- `SessionGate` in the `(app)` and `(setup)` layouts holds the outlet until the session query resolves, because `revalidateSession()` empties the cache while the app stays mounted. Pages below it read the session directly and never handle its pending or error state.
- Validity is `isValidSession()` in `lib/queries/session.ts` – both `user` and `session` must be present. `beforeLoad`, `SessionGate`, and the login/signup guard all go through it.
- A background refetch, which starts each time the tab becomes visible again, must not take the page down: `SessionGate` throws only without a valid cached session or on a 401.
- After login: call `revalidateSession(queryClient, router)` – empties the cache + invalidates router so `beforeLoad` fetches fresh data and redirects. Navigate yourself only if the login page is still open after that, which means its session request failed.
- Validate a `returnTo` search param with `returnToSearchSchema` from `lib/auth-config.ts`, which prevents open redirects. Anything else a redirect takes from outside goes through `getSafeRedirectUrl()`.
- `useSignOut()` ends the server session, then writes `null` to the cache and redirects to `/login`, with a `returnTo` if given one. Both happen in `onSuccess` – a failed sign-out must not look like a successful one.

## Organizations

- The user reads "workspace" for an organization: in visible text, accessible labels, emails and error messages, also those of the API. Components and hooks that present one are named for it too, such as `WorkspaceSwitcher` in `components/workspace/`. Data and scope keep "organization", Better Auth's name: queries, mutations, types, `OrganizationGate`, route params, keys and error codes. `lib/auth.ts` rewords Better Auth's own messages.
- The URL names the organization, see `docs/adr/0020-organization-urls.md`. Never read or set the session's active organization, and identify the organization in requests by its ID, not its slug.
- Entering `(app)` and leaving `/onboarding` follow one rule, `canEnterApp()` in `lib/guards.ts`, which `MembershipGate` applies to mounted pages. Do not add an "onboarding completed" flag.
- Pages in `$organizationSlug` get `{ userId, organizationId }`, both non-null, from `useTenantScope()`, provided by `OrganizationGate`. It remounts them on a switch, so their local state needs no key. A component outside it that holds state of an organization needs one.
- Name an organization through `lib/organization-names.ts`, or `useOrganizationLabel(scope)` from `lib/queries/organization.ts` for the one on the page, which tells apart equal names. Never render `organization.name` alone.
- `useWorkspaceSwitcher()` is for the shell: outside organization pages, its `current` is the one used last. A page takes only the received invitations from it. After an organization is gone, leave its pages with `exitOrganization()`.

## tRPC Client

- `credentials: "include"` for cookie-based auth, batched via `httpBatchLink`.
- API URL is always the same-origin `/api/trpc` – proxied by the vite dev server, forwarded by the site worker in production.
- `lib/trpc.ts` exports only `trpcClient`. Query modules in `lib/queries/` wrap it in `queryOptions()` factories so each concern has one cache-key definition.
- Every call that reads or changes a user's data, except signing out and reading the session, names the user on the page, not the one in `getCachedSession()`: `{ context: { userId } }` for tRPC, `fetchOptions: { headers: forUser(userId) }` for Better Auth. Another tab can sign in as someone else, and the API then refuses the request instead of answering with their data.
- Not every server call is tRPC. Auth and organization mutations, and Stripe's checkout and portal, go through the Better Auth client – wrapping them would duplicate a boundary the plugin already enforces. What no plugin does, such as `billing.end`, is a tRPC mutation. Reads that join plugin state with application data (`billing.subscription`) stay tRPC.

## Components

- Named exports, functional only. shadcn/ui from `@repo/ui`.
- Navigation: `<Link>` from TanStack Router with `activeProps` for active styling, for every route this SPA owns. Crossing to an edge-owned URL needs a document navigation – `<a href="/">` in `auth-form.tsx` and `unsubscribe.tsx`, because `/` is a protected route of this app and only the edge router can answer it with the marketing page.
- Name a page in its route's ``staticData: { title: msg`…` }``, which becomes the document title, followed by the organization on its pages, and give it an `<h1>`: the shell focuses it when the link that led there is gone.
- Route context: `Route.useSearch()` for search params, `Route.useRouteContext()` for data a route's `beforeLoad` actually returns.
- `components/layout/sidebar-nav.tsx` has two navigations: `ProductNav`, and `SettingsNav`, which replaces it in the settings. Product pages go in the first, pages that configure the account or the organization in the second. See `docs/adr/0016-settings-in-the-app-shell.md`.
- A closed sidebar is `inert`, and so is the page under an open drawer. Give a menu in the sidebar `onPick`, which closes the drawer, and return its focus with `focusFirstReachable()`.
- Keep state local until it crosses a component or route boundary. The "Client State" section of `docs/frontend/state.md` says where it goes then.

## Text and Languages

English ships alone, but every text a user reads goes through Lingui, so that a language is only a catalog (`docs/adr/0034-lingui-for-app-text.md`, `docs/frontend/i18n.md`).

- In JSX, `<Trans>`. For strings and attributes, `t` from `useLingui()` in `@lingui/react/macro`, called above any early return. Outside a component, in state, in `staticData` and in lookup tables, `msg` from `@lingui/core/macro`, translated when it shows. Never import `t` from `@lingui/core/macro`: it does not follow a change of language.
- Translate whole sentences. Do not join translated fragments, or put a word such as "admin" into a sentence: write each sentence out, or use `plural` or `select`. Links and bold text go inside `<Trans>`.
- Put values in named constants first, because translators see the name: `{endDate}`, not `{0}`.
- Text of people or the API goes into a message through `t`. `<Trans>` reads `<b>a</b>` in a string value as a tag and drops it, so give it such a value as an element: `const phrase = <strong>{name}</strong>`.
- An error in state is a `UiMessage`: `msg` for the app's words, a string for the API's, which shows as it is. Throw the app's own errors as `UiError`, and where one can arrive, read the error with `getUiMessage()`, or a value of any type with `getErrorMessage()`.
- Dates go through `formatDate(i18n, date)`.
- Not translated: names and other content of users, plan names, `console` output, and what only developers see.
- After changing text, run `bun i18n:extract` and commit `locales/`. The build and CI fail if you forget, because production has only the IDs of messages, and shows one that is not in the catalog as its ID.
- Tests that render without `renderApp()` need `<I18nProvider i18n={i18n}>`. Assert the English text.

## Theming

- The theme on `<html>` is written by exactly two things: the inline script in `index.html` (pre-paint) and `<ThemeSync />` in `lib/theme.tsx` (everything after). Read via `useTheme()`; never toggle the class from a component.
- `theme` is what the user chose (`light` | `dark` | `system`); `resolvedTheme` is what is showing (`light` | `dark`) and is derived, never stored. To style by theme in JavaScript, read `resolvedTheme`.
- Mounting never writes to storage – the default stays absent until the user picks. An absent key and a stored `"system"` behave identically, so don't build logic on the difference.
- The inline script duplicates the resolution logic on purpose – it runs before the bundle, so dark-mode users don't get a white flash. Its storage key and JSON encoding must match `theme.tsx`; `theme.test.tsx` guards the pair.
- The OS setting is read during render. Starting from a guess would repaint a frame after the inline script already got it right – `theme.test.tsx` guards this.
- `--theme-color` in `styles/globals.css` is the source for `<meta name="theme-color">`. `index.html` (both values) and `public/site.manifest` (light) must repeat it, since they load before any stylesheet. Change them together – no test catches this drift.
- `site` serves the domain, so in production every file in `public/` except `_headers` comes from the copy in `apps/site/public/`. `edge-routing.test.ts` keeps the two in step; import anything only the app needs, and Vite bundles it under `/_app`.

## Error Handling

- `AppErrorBoundary` (root) shows generic error UI. `AuthErrorBoundary` (in the `(app)` layout) and `RouteError` (`errorComponent` of `(app)` and `(setup)`) show sign-in recovery UI on 401/UNAUTHORIZED; 403 falls through to the generic one. Only `RouteError` runs the guards again, so do not put a boundary inside `(setup)`, whose pages have guards of their own.
- `Devtools` mounts as a sibling of `AppErrorBoundary`, not inside it, and carries its own silent boundary – neither can unmount the other.
- Utilities in `lib/errors.ts`: `getErrorStatus()`, `isUnauthenticatedError()`, `getErrorMessage()` (a `UiMessage`), `isDeniedError()` (401, 403 or 409), `isModuleLoadError()` (the generic error UI then offers a page reload), and `retryUnlessDenied()`, the `retry` of queries that need a session or a membership.
