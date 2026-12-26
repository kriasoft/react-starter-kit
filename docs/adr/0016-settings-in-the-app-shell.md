# ADR-0016 Give settings their own navigation in the app shell

## Context

A multi-tenant app has three kinds of pages: the product, the user's own account, and the administration of an organization. In one flat navigation they compete, and it is unclear whether a setting applies to the user or to everyone in the organization.

## Decision

Settings are routes in the same shell as the product: `/settings/*` for the user, `/<slug>/settings/*` for an organization ([ADR-0020](./0020-organization-urls.md)). While one is open, `SettingsNav` replaces `ProductNav` in the sidebar, with **Back to app** on top. Both are in `apps/app/components/layout/sidebar-nav.tsx`.

`SettingsNav` groups pages by whom they affect. **Personal** comes first and names no organization. **Organization** starts with the switcher, so it is visible which one its pages change, and switching stays on the same page. Over a personal page, whose URL names no organization, it shows the one used last. The header that stands in for a closed sidebar follows the same rule: it names the organization only over pages that belong to it.

A new page goes in `ProductNav` if people use it to do their work, and in `SettingsNav` if it configures the account or the organization.

## Alternatives

- **One navigation with a Settings group** – grows with every product page and every setting, and mixes the two on each screen.
- **A second column next to the product navigation** – leaves too little width for lists on small laptops, and shows two navigations at once.
- **A settings dialog** – keeps the page behind it. Opened from local state, it has no URL to share, to return to from Stripe, or to open after signing in. Routed, it has one, but a direct visit still needs a page to put behind it.
- **shadcn's `Sidebar`** as the shell – on phones it is a `Sheet`, which unmounts when closed, and on desktop a closed one stays in the tab order. The switcher and the account menu need a sidebar that stays mounted and is `inert` while closed. Ours uses the same `--sidebar-*` theme tokens.

## Consequences

- The product pages are one click further away while settings are open. **Back to app** opens the dashboard of the organization in the switcher, not the page the user came from.
- The shell needs an organization, so the account page does too. Users without one cannot manage their account until they create or join an organization, but they can sign out.
