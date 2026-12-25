# ADR-0016 Settings replace the product navigation

## Context

A multi-tenant app has three kinds of screens: the product, the user's own account, and the administration of an organization. In one flat navigation they compete, and it is unclear whether a setting applies to the user or to everyone in the organization.

## Decision

Settings are routes under `/settings/*` in the app shell. While one is open, `SettingsNav` replaces `ProductNav` in the same sidebar, with **Back to app** on top.

- **Personal comes first and names no organization.** The sections of the active organization follow under its switcher, so it is visible what they apply to. Switching keeps the section.
- **The shell stays outside `SessionGate` and `OrganizationGate`.** They unmount what they hold each time the session is reloaded, which would drop an open dialog, a failed switch and the focus. The sidebar takes its scope from `useOrganizationSwitcher()`, which bridges the gap; pages take theirs from `useTenantScope()`.
- **There is one switcher at a time.** Its state and trigger are shared, so the header of a closed sidebar only names the organization, and only on its own pages: over the personal settings it says just **Settings**.
- **A pick in the drawer closes it.** The page under an open drawer is inert and covered, and so would be the notice of a failed switch.
- **Billing is linked once the API confirms it, or if the request fails.** A failure does not prove that billing is off, so the page shows the error. In development the link is always there, and the page says how to set billing up: otherwise nobody who clones the kit would learn from the app that it exists. In production that would be a dead end for customers.
- **Back to app opens `/`.** It is the only product page. Once there are more, return to the last one, but only to a path of this app.

## Alternatives

- **A settings dialog** – keeps the page behind it. Opened from local state, it has no URL to share, to return to from Stripe, or to open after signing in. Routed, it has one, but a direct visit still needs a page to put behind it, and long lists such as members get less room.
- **A second column next to the product navigation** – leaves too little width for lists on small laptops, and two navigations to tell apart.
- **shadcn's `Sidebar`** – its phone version is a `Sheet`, which unmounts when closed, and its closed desktop sidebar stays in the tab order. The switcher and account menu need one mounted sidebar that is `inert` while closed. Ours uses the same `--sidebar-*` theme tokens.

## Consequences

A page under `/settings/` still requires an active organization, the account page included. Users without one cannot manage their account. They can still sign out on the onboarding and invitation pages, and a theme chosen earlier in the browser applies.

Links to `/settings` and `/members` redirect, so both stay in `APP_PATHS`.
