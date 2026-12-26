# Personal Data

What the starter stores about people, who else receives it, and what stays in the browser. Use it to answer a privacy policy generator or a lawyer. It describes the code as shipped, not your deployment: add what you change, and check each provider's own terms.

## Stored in the Database

| Data | Table | Kept until |
| --- | --- | --- |
| Name, email address and picture | `user` | You delete the user |
| ID and tokens of a linked Google account | `account` | You delete the user |
| Public key, credential ID, authenticator model and name of each passkey | `passkey` | You delete the user, or the passkey is removed |
| IP address and browser (user agent) of each session | `session` | Sign-out, or you delete the user. An expired row can remain |
| Email address with a pending emailed code, which is encrypted, and the state of a Google or passkey sign-in or setup under way | `verification` | Used. An expired row can remain |
| Organization membership and role | `member` | The member leaves or is removed, or the organization or user is deleted |
| Name, slug and logo of an organization, which can name a person | `organization` | The organization is deleted |
| Email address of everyone invited, with or without an account, who invited them, to which organization, and the outcome | `invitation` | The organization or the inviter is deleted, not when the invitation expires |
| Email address that a code or an invitation was requested for, even if no email was sent, or user ID of an inviter, for the [limits](../auth/index.md#rate-limiting) | `email_limit` | About an hour. Later emails remove expired rows, so some can remain |
| Email address that turned off a category of optional email, such as [invitations](../auth/organizations.md#turning-off-invitation-emails) | `email_suppression` | The person undoes it |
| Plan and Stripe IDs of an organization | `subscription` | The organization is deleted |

No scheduled job deletes old rows. The app cannot delete a user or export their data, so handle such requests yourself or build it.

## Shared with Providers

| Provider | Receives | When |
| --- | --- | --- |
| Cloudflare | All requests, with IP addresses, and the Workers' logs | Always |
| Neon | Everything in the database | Always |
| Resend | Recipient address and the content of each email | `RESEND_API_KEY` is set |
| Google Fonts | IP address and browser of everyone who opens the app | Always. Host the font yourself to stop it |
| Google | That the person signs in to your app. It returns their name, email address and picture | Someone signs in with Google |
| Stripe | Name and ID of the organization, user ID of whoever starts the checkout, and what the payer enters there | Billing is on and someone starts a checkout, or later renames the organization |

An invitation email also shows the inviter's email address to the recipient. The API's own request log has the route, status and duration, without addresses or tokens.

## Kept in the Browser

| Name | Where | Purpose |
| --- | --- | --- |
| `__Secure-better-auth.session_token` | Cookie, 7 days, renewed with use | Keeps the person signed in |
| `__Host-auth` | Cookie, until the browser closes | Tells the edge that `/` should open the app. See [ADR-0001](../adr/0001-auth-hint-cookie.md) |
| `theme` | `localStorage` | Light or dark theme |
| `otp-request` | `sessionStorage`, until the tab closes | The address a sign-in code was sent to, so that a reload returns to the code |

These are the names over HTTPS. Better Auth also sets short-lived cookies during a Google or passkey sign-in. The starter has no analytics, advertising or tracking.
