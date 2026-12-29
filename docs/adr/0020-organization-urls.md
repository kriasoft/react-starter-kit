# ADR-0020 The URL names the organization, by its slug at the root

## Context

A user can belong to several organizations and have them open in several tabs. The session has an active organization, but all tabs share it. If the pages followed it, a switch in one tab would change the others, a link would not say whose page it opens, and concurrent switches would race. The API does not need it either, because each request names its organization and is checked ([ADR-0014](./0014-organization-procedure.md)).

## Decision

Pages of an organization live under `/<slug>`: `/acme`, `/acme/settings/members`. Personal pages, such as `/settings/account`, do not.

- **The slug is an address, never proof of access.** `OrganizationGate` looks it up in the user's own list and gives the pages the ID, which they send. An unknown slug and one without access therefore get the same answer, without a request that could tell them apart. Requests identify an organization by its ID, and carry a slug only to create an organization or change its URL.
- **`session.activeOrganizationId` has no role in the app: no page reads or sets it.** Creating an organization passes `keepCurrentActiveOrganization`, but Better Auth still sets it on accepting an invitation, and clears it on leaving and deleting. Do not send a request without an organization ID, because the plugins would then fall back to it, and so does `authorizeInvite()`, to check the organization that the plugin would use.
- **`/` opens the organization used last**, and the personal settings show it in the sidebar. The browser remembers its ID (`apps/app/lib/last-organization.ts`): per tab first, so that tabs that have opened one stay apart, then for any other tab. A wrong or missing value only costs a click.
- **Switching is a link** to the same section of the other organization, without the search params, which can refer to the previous one's data.
- **One rule for slugs**, `getOrganizationSlugError()` in `packages/shared`: 3 to 50 lowercase letters, digits and hyphens, and no reserved word. The API enforces it on create and update. The site worker uses it too, so the two cannot disagree.
- **At the edge, everything else wins.** Static files, marketing pages, `/api/*` and the app's own paths are matched first. Of the rest, the worker forwards what can be a slug, with `X-Robots-Tag: noindex`. Only the first segment counts: a file name or a reserved word there gets a real 404, while `/acme/missing.pdf` gets the app with status 200, because a page may have such a path.
- **An organization whose slug breaks the rule opens in Settings → General**, from `/` and from the switcher. A word can be reserved after an organization took it. The dashboard of `login` is the login page, which leads back to `/`, forever, while `/login/settings/general` still opens. The page says that the URL is not allowed, and an owner or admin changes it there. If the edge answers 404 to a reload of it, `/` leads back. No migration does it for them, because each new word would need its own.
- **A changed slug has no redirect.** The form warns that old links stop working. A redirect would have to keep the old slug from others, or send its links to whoever takes it next.
- **A switch remounts the page.** `OrganizationGate` keys the pages by the user and the organization's ID, because the router keeps a page mounted when only the slug changes, and a draft or an open dialog would end up under another organization. A new slug keeps the ID, and so the page.
- **A failed creation is recovered by its slug**, among the organizations that were not in this tab's list before the first attempt with it. The user picks the slug, so without that condition an existing organization would pass for the new one. One joined elsewhere since the list was last fetched still can, which only opens an organization the user belongs to.

## Alternatives

- **`/o/<slug>`** – no reserved words, no collisions, and real 404s for everything outside `/o/`. The better choice for a product that adds top-level pages often. We prefer the shorter URL, and pay with the list of reserved words.
- **Subdomains** – need wildcard DNS and certificates, cookies for the parent domain and an origin check per tenant.
- **The ID in the URL** – never changes or collides, but nobody can read it.
- **Setting the active organization from the URL** – keeps the shared state, and with it the races between tabs.
- **Looking up slugs at the edge** – gives real 404s for unknown organizations, but puts a database query before every page, and tells visitors which slugs exist.

## Consequences

- A new top-level route or marketing page needs its name in `RESERVED_SLUGS`. `edge-routing.test.ts` fails without it. An organization may already have that slug, and then has to change it, so check the database first. Likely names are reserved from the start.
- A mistyped one-word URL such as `/pricng` answers 200: the login page for a visitor, "Page not found" for a user. Search engines do not index it.
- The create form reveals that a slug is taken, as with any name that is unique. So do Better Auth's slug check and lookups by slug, which tell a signed-in user nothing beyond that and therefore stay on.
- A slug can move to another organization. Whoever belongs to both would follow an old link to the wrong one, which the page names. So would an open tab, once it refetches the list.
- An organization that is missing from the list, which stops at 100, cannot be opened ([ADR-0013](./0013-every-user-has-an-organization.md)).
