# ADR-0032 Say workspace in the UI, organization in the data

## Context

Signing up takes no organization, but entering the app does ([ADR-0013](./0013-every-user-has-an-organization.md)), also for someone who works alone. Asking that person to create an "organization" suggests that the product is for companies. "Workspace" fits one person as well as a team.

Better Auth calls it an organization in its tables, endpoints, client methods, permissions and error codes. So `WorkspaceSwitcher` next to `useOrganizationsQuery()` looks like a rename that someone did not finish.

## Decision

A workspace is an organization, one to one. Which word to use depends on who reads it:

- **Workspace** in what users read: pages, accessible labels, emails, error messages and what an assistant is told. Also in the names of components and hooks that present it, such as `WorkspaceSwitcher`, so that they match the screen.
- **Organization** in everything that stores, fetches or guards it: the schema, API, route params, queries, types, error codes and gates such as `OrganizationGate`. Technical docs use it too.

Better Auth's own error messages say organization, so the app shows [its own words](../frontend/i18n.md#errors-from-the-server) for those that people can meet.

## Alternatives

- **Organization everywhere** – one word, but the wrong one for a person working alone, in onboarding.
- **Workspace everywhere** – Better Auth can map table and field names, but its endpoints, client methods and error codes keep theirs. The seam would move into the data layer, where a mix-up costs more than a wrong label.
- **Workspaces inside an organization** – another level of members, access and billing, which nothing here needs.

## Consequences

- Contributors have to know both words, and a search for one finds only half of the code.
- An API error can say "workspace" next to a code such as `ORGANIZATIONS_CHANGED`. Clients must rely on the code, not the text.
- An error of Better Auth that the app does not know shows Better Auth's text, which can say "organization". Give a newly reachable one a message.
- While the two map one to one, a `workspace` table, type or ID would only be a second name for the same data. A product that needs workspaces inside an organization has to revisit this decision.
