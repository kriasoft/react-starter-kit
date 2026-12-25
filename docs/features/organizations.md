---
outline: [2, 3]
---

# Organizations & Membership

✓ Included · ◐ Partial or API only · ○ Missing or disabled

## Organizations

- ✓ Join multiple organizations and switch between them in the header
- ✓ Choose an organization, accept an invitation or create one during onboarding
- ✓ Create an organization as its owner with a non-guest account, while you belong to fewer than five — the five-membership limit does not apply to accepting an invitation
- ✓ Access and billing are per organization — with Stripe configured, owners and admins manage the subscription
- ◐ Rename or delete an organization — API only, no app screen
- ○ Subscription plan member limits — not enforced
- ○ [Teams](/recipes/teams) — a recipe, not in the app

## Members

- ◐ Roster shows the first 100 members — viewers beyond that list get no member controls
- ✓ Owners change roles and remove other members, including other owners
- ✓ Admins change roles between admin and member and remove non-owners
- ✓ Anyone can leave unless they are the sole owner
- ○ Custom roles, or several roles per member

## Invitations

- ✓ Owners and admins view and cancel pending invitations
- ✓ Owners and admins with a verified email send and resend invitations
- ✓ Recipients accept or decline using the verified email address that received the invitation
- ◐ Received invitations appear in onboarding only, though email links work for active users
- ✓ Invitations expire after seven days
- ◐ Invitations grant member only — promote after joining
- ✓ Acceptance is refused once an organization has 100 members, the plugin default

[Organizations guide](/auth/organizations) · [ADR-0012](/adr/0012-organization-invitations)
