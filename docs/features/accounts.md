# Accounts & Sign-in

✓ Included · ◐ Partial, or API only (works, but has no screen) · ○ Missing or disabled

## Sign-in

- ✓ Sign in or sign up with a 6-digit email code
- ✓ Resending a code sends the same one while it is valid, and a reload returns to the code step
- ✓ Email codes expire, allow only a few wrong guesses and, outside development, are [limited per address](../auth/index.md#rate-limiting)
- ✓ Sign in or sign up with Google, when Google credentials are configured
- ✓ Sign in with a passkey, without entering an email — not on sign-up
- ○ Email and password — off by default, [a recipe](../recipes/password-sign-in.md) adds it
- ◐ Guest sessions — API only

## Account settings

**Settings → Account** (`/settings/account`) is the same in every organization, but you need to belong to one. Only deleting the account works without, from onboarding.

- ✓ Change your name
- ◐ Set a profile picture by URL — API only, and the app does not show it
- ✓ Add passkeys, with an optional name, and list or remove them — adding one needs a recent sign-in
- ◐ Rename a passkey — API only
- ✓ Sign out, or sign out all other sessions at once
- ◐ List sessions, or sign out one other session — API only
- ✓ Light, dark or system theme — saved per browser
- ✓ Delete your account, after a recent sign-in and typing your email address — also deletes the organizations that only you belong to
- ✓ If others belong to an organization you alone own, the dialog names it and links to where you can make someone else an owner or delete it — a [live subscription](../billing/checkout.md#deleting-an-organization) has to end first, and the dialog says when it does if it is already canceled
- ○ Change email address

[Email & OTP](../auth/email-otp.md) · [Social providers](../auth/social-providers.md) · [Passkeys](../auth/passkeys.md) · [Sessions](../auth/sessions.md) · [Deleting an account](../auth/index.md#deleting-an-account) · [ADR-0025](../adr/0025-account-deletion.md)
