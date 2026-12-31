# Personal Data

What the starter stores about people, who else receives it, and what stays in the browser. Use it to answer a privacy policy generator or a lawyer. It describes the code as shipped, not your deployment: add what you change, and check each provider's own terms.

## Stored in the Database

| Data | Table | Kept until |
| --- | --- | --- |
| Name, email address and picture | `user` | The user is deleted |
| ID and tokens of a linked Google account | `account` | The user is deleted |
| Public key, credential ID, authenticator model and name of each passkey | `passkey` | The passkey is removed, or the user is deleted |
| IP address and browser (user agent) of each session | `session` | The person signs out, it expires, or the user is deleted |
| Email address and encrypted code of a sign-in by email. State of a Google sign-in, or of adding or using a passkey. An app's authorization that is still to be completed, with the user ID | `verification` | Used or expired |
| Organization membership and role | `member` | The member leaves or is removed, or the organization or user is deleted |
| Name, slug and logo of an organization, which can name a person | `organization` | The organization is deleted |
| Email address of everyone invited, with or without an account, the inviter, the organization and the outcome | `invitation` | The organization or the inviter is deleted, or the invited person [deletes their account](#when-someone-deletes-their-account), not when the invitation expires |
| Email address that a code or an invitation was requested for, or user ID of the inviter, for the [limits](../auth/index.md#rate-limiting) | `rate_limit` | About an hour |
| IP address, or IPv6 network, of everyone who tries to sign in, for the same limits | `rate_limit` | About an hour |
| Email address and the kind of [optional email](../email.md#optional-emails) it turned off | `email_suppression` | The person undoes it |
| Which [apps](../recipes/mcp-server.md), such as AI assistants, someone has connected, to which organization, hashes of their refresh tokens, and the answer to each refresh, encrypted | `oauth_consent`, `oauth_refresh_token` | The person disconnects the app or leaves the organization, or the user is deleted. Refresh tokens and answers also once they expire, after 30 days |
| The ID that [Gemini](../recipes/mcp-server.md#connect-gemini) has for the Google account of someone who connected it | `oauth_client` | Nobody is connected through it any longer, at least a day after the last approval. Not if you have disabled it, or registered it by its URL |
| Plan and Stripe IDs of an organization | `subscription` | The organization is deleted |

No scheduled job deletes expired rows, so some remain for longer. Those in `verification` and `rate_limit` go as other people sign in or send invitations, those in `oauth_refresh_token` as connected apps get new tokens, Gemini's in `oauth_client` as other people connect Gemini, and an expired session when its browser next opens the app.

The app cannot export someone's data, so handle such requests yourself or build it.

## When Someone Deletes Their Account

People can [delete their account](../auth/index.md#deleting-an-account) themselves. That removes their row in `user` and, with it, their linked accounts, passkeys, sessions, memberships and connected apps, the invitations they sent, and those sent to their address if it is verified. Organizations that nobody else belongs to go too, with everything in them.

These stay:

- **`email_suppression`**, or emails that the person has turned off would start again. Delete the row if they ask for it.
- **`verification`**, with an unused sign-in code for their address, and **`rate_limit`**, until they expire and are removed as above.
- **`oauth_client`**, with the ID that Gemini had for their Google account, until it is removed as above. One that you disabled or registered by its URL stays until you delete it, and so do all of them if you delete the client `gemini`, because nobody can connect Gemini then.
- **Organizations that others belong to**, including a name, URL or logo that says who the person is.
- **What providers have**: Stripe keeps its customers with their invoices, Resend the emails it sent, and Neon and Cloudflare their backups and logs for as long as you set. Delete it there if you have to.
- **The passkey on the person's device**, and your app in the list of connected apps of their Google account. Neither opens the deleted account, and only they can remove them.
- **`theme` and `last-organization:<user ID>`** in the [browser](#kept-in-the-browser).

To delete someone on request, let them do it in the app. With SQL, nothing checks for organizations without an owner or for subscriptions, and the invitations sent to that person's address stay.

## Shared with Providers

| Provider | Receives | When |
| --- | --- | --- |
| Cloudflare | All requests, with IP addresses, and the Workers' logs | Always |
| Neon | Everything in the database | Always |
| Resend | Recipient address and the content of each email | `RESEND_API_KEY` is set |
| Google Fonts | IP address and browser of everyone who opens the app | Always. Host the font yourself to stop it |
| Google | That the person signs in to your app. It returns their name, email address and picture | Someone signs in with Google |
| Stripe | Name and ID of the organization, user ID of whoever starts the checkout, and what the payer enters there | Someone starts a checkout, or renames the organization after one |

An app that someone connects through [MCP](../recipes/mcp-server.md) receives the name of the organization they choose and, for owners and admins, its numbers of members and pending invitations. Its access token contains the IDs of the user, their session and the connection. Its operator is chosen by the person, and registered by you.

An invitation email also shows the inviter's email address to the recipient.

## Kept in the Browser

| Name | Where | Purpose |
| --- | --- | --- |
| `__Secure-better-auth.session_token` | Cookie, 7 days, renewed with use | Keeps the person signed in |
| `__Host-auth` | Cookie, until the browser closes | Tells the edge that `/` should open the app. See [ADR-0001](../adr/0001-auth-hint-cookie.md) |
| `theme` | `localStorage` | Light or dark theme |
| `last-organization:<user ID>` | `localStorage` and `sessionStorage` | The ID of the organization opened last, for `/`. It stays after sign-out, and after the account is deleted. See [ADR-0020](../adr/0020-organization-urls.md) |
| `otp-request` | `sessionStorage`, until the tab closes | The address a sign-in code was sent to, so that a reload returns to the code |

These are the names over HTTPS. Better Auth also sets short-lived cookies during a Google or passkey sign-in. The starter has no analytics, advertising or tracking.
