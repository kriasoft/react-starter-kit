# Accounts & Sign-in

✓ Included · ◐ Partial, or API only (works, but has no screen) · ○ Missing or disabled

## Sign-in

- ✓ Sign in or sign up with a 6-digit email code
- ✓ Resending a code sends the same one while it is valid, and a reload returns to the code step
- ✓ Email codes expire, allow only a few wrong guesses and, outside development, are [limited per email address](../auth/index.md#rate-limiting)
- ✓ Outside development, sign-in requests are also [limited per IP address](../auth/index.md#rate-limiting), with room for an office that shares one
- ✓ Sign in or sign up with Google, when Google credentials are configured
- ✓ Sign in with a passkey, without entering an email — not on sign-up
- ○ Email and password — off by default, [a recipe](../recipes/password-sign-in.md) adds it
- ○ Guest sessions — off by default, [a recipe](../recipes/guests.md) adds them

## Account settings

**Settings → Account** (`/settings/account`) is the same in every workspace, but you need to belong to one. Without one, you can still delete your account from onboarding.

- ✓ Change your name, up to 100 characters — a longer one from Google is shortened on sign-up
- ◐ Set a profile picture by URL — API only, and the app does not show it
- ✓ Add passkeys, with an optional name, and list or remove them — adding one needs a recent sign-in
- ◐ Rename a passkey — API only
- ✓ Sign out, or sign out all other sessions at once
- ◐ List sessions, or sign out one other session — API only
- ✓ Light, dark or system theme — saved per browser
- ✓ Delete your account, after a recent sign-in and typing your email address — not while you are the sole owner of a workspace that others belong to
- ✓ Workspaces that only you belong to are deleted with your account — if any of them has a [live subscription, or one whose first payment is pending](../billing/checkout.md#deleting-an-organization), the whole deletion is refused
- ○ Change email address
- ○ Languages other than English — [a recipe](../recipes/new-language.md) adds one

## Connected apps

- ✓ See the apps you’ve given access to a workspace in **Settings → Account → Connected apps**, and disconnect each from one workspace at once — also after MCP is turned off

Connecting and using an app, such as an AI assistant, needs [MCP turned on](../recipes/mcp-server.md), and each app registered by whoever runs the product. [Gemini](../recipes/mcp-server.md#connect-gemini) is registered once for all of its users.

- ✓ Connect an app to one workspace, after choosing it and seeing what the app can read
- ✓ Ask an assistant whether you can invite a number of people — by your role and the free places, without changing anything
- ○ Apps that register themselves
- ○ Changing anything through an app

[Email & OTP](../auth/email-otp.md) · [Social providers](../auth/social-providers.md) · [Passkeys](../auth/passkeys.md) · [Sessions](../auth/sessions.md) · [Deleting an account](../auth/index.md#deleting-an-account) · [ADR-0025](../adr/0025-account-deletion.md) · [ADR-0031](../adr/0031-mcp-server.md)
