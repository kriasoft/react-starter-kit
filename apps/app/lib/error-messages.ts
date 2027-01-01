/** @file What an error tells the user. See docs/frontend/i18n.md#errors-from-the-server. */

import type { MessageDescriptor } from "@lingui/core";
import { msg, plural } from "@lingui/core/macro";
import type { ApiErrorCode } from "@repo/api";

import type { auth } from "./auth";
import { UiError, type UiMessage } from "./i18n";

type ProviderCode = keyof typeof auth.$ERROR_CODES;

/**
 * Better Auth's errors that people can meet. Its own text can say "organization", which
 * the app calls a workspace. One code can have several causes, and its message has to be
 * true for all of them.
 */
const providerMessages: Partial<Record<ProviderCode, MessageDescriptor>> = {
  // The session has ended or, on the billing page, the user's role has changed
  UNAUTHORIZED: msg`You’re signed out, or no longer have access. Reload the page.`,
  INVALID_EMAIL: msg`Enter a valid email address.`,

  CHALLENGE_NOT_FOUND: msg`This passkey request is no longer valid. Try again.`,
  PASSKEY_NOT_FOUND: msg`This passkey was not found. It may have been removed.`,

  ORGANIZATION_NOT_FOUND: msg`This workspace no longer exists.`,
  USER_IS_NOT_A_MEMBER_OF_THE_ORGANIZATION: msg`You are not a member of this workspace.`,
  YOU_ARE_NOT_A_MEMBER_OF_THIS_ORGANIZATION: msg`You are not a member of this workspace.`,
  YOU_ARE_NOT_ALLOWED_TO_UPDATE_THIS_ORGANIZATION: msg`You are not allowed to update this workspace.`,
  YOU_ARE_NOT_ALLOWED_TO_DELETE_THIS_ORGANIZATION: msg`You are not allowed to delete this workspace.`,
  YOU_HAVE_REACHED_THE_MAXIMUM_NUMBER_OF_ORGANIZATIONS: msg`You belong to too many workspaces to create another one.`,
  ORGANIZATION_HAS_ACTIVE_SUBSCRIPTION: msg`The subscription of this workspace has to end first.`,

  // The user or the other member, whoever has left
  MEMBER_NOT_FOUND: msg`The membership no longer exists. Reload the page.`,
  YOU_ARE_NOT_ALLOWED_TO_UPDATE_THIS_MEMBER: msg`You are not allowed to update this member.`,
  YOU_ARE_NOT_ALLOWED_TO_DELETE_THIS_MEMBER: msg`You are not allowed to remove this member.`,
  // Also when an admin removes an owner
  YOU_CANNOT_LEAVE_THE_ORGANIZATION_AS_THE_ONLY_OWNER: msg`The only owner cannot leave, and only an owner can remove another owner.`,
  YOU_CANNOT_LEAVE_THE_ORGANIZATION_WITHOUT_AN_OWNER: msg`A workspace needs at least one owner.`,

  YOU_ARE_NOT_ALLOWED_TO_INVITE_USERS_TO_THIS_ORGANIZATION: msg`You are not allowed to invite people to this workspace.`,
  YOU_ARE_NOT_ALLOWED_TO_CANCEL_THIS_INVITATION: msg`You are not allowed to cancel this invitation.`,
  USER_IS_ALREADY_A_MEMBER_OF_THIS_ORGANIZATION: msg`User is already a member of this workspace.`,
  USER_IS_ALREADY_INVITED_TO_THIS_ORGANIZATION: msg`User is already invited to this workspace.`,
  INVITATION_LIMIT_REACHED: msg`This workspace has too many pending invitations. Cancel some, then try again.`,
  INVITATION_NOT_FOUND: msg`This invitation is no longer valid.`,
  // For the person who accepts. Inviting has a code of its own, `NO_FREE_PLACES`
  ORGANIZATION_MEMBERSHIP_LIMIT_REACHED: msg`This workspace has no room for new members right now. Ask the person who invited you to make room, then try again.`,

  ALREADY_SUBSCRIBED_PLAN: msg`This workspace is already subscribed to this plan.`,
};

/** A message, or how to make one from the values sent with the error, if they are there. */
type ApiMessage =
  | MessageDescriptor
  | ((error: ServerError) => MessageDescriptor | undefined);

/** Our API's own errors. */
const apiMessages: Record<ApiErrorCode, ApiMessage> = {
  TOO_MANY_REQUESTS: ({ retryAfterSeconds }) => {
    if (typeof retryAfterSeconds !== "number") return undefined;
    const minutes = Math.ceil(retryAfterSeconds / 60);
    return msg`Too many requests. Try again in ${plural(minutes, { one: "# minute", other: "# minutes" })}.`;
  },
  ANOTHER_USER_SIGNED_IN: msg`Another account is now signed in to this browser. Reload the page.`,

  RESERVED_ORGANIZATION_SLUG: msg`This URL is reserved. Choose another.`,
  INVALID_ORGANIZATION_SLUG: msg`Use 3 to 50 lowercase letters, numbers and hyphens, with no hyphen at either end.`,

  NO_FREE_PLACES: ({ limit }) =>
    typeof limit === "number"
      ? msg`No free places: your plan’s member limit is ${limit}, and pending invitations count.`
      : undefined,
  INVITATION_NOT_PENDING: ({ email }) =>
    typeof email === "string"
      ? msg`The invitation to ${email} is no longer pending.`
      : undefined,

  CHECKOUT_CONFLICT: msg`Another checkout was just started for this workspace. If you have it open, continue there. Otherwise, try again to replace it.`,
  SUBSCRIPTION_EXISTS: msg`This workspace already has a subscription or a pending payment. Check the billing portal, or reload the page in a few minutes.`,
  STRIPE_UPGRADE_FAILED: msg`Stripe could not open this plan. Your plan has not changed. Try again later, or contact support.`,
  BILLING_DISABLED: msg`Billing is turned off.`,
  BILLING_ROLE_REQUIRED: msg`Only owners and admins can manage billing.`,
  SUBSCRIPTION_NOT_ENDABLE: msg`The subscription has changed, or something in it is not settled yet. Check it in the billing portal, or contact support.`,

  // The dialog then lists the workspaces
  SOLE_OWNER: msg`You are the only owner of a workspace that others belong to. Make someone else an owner, or delete the workspace.`,
  ORGANIZATIONS_CHANGED: msg`Your workspaces have changed. Check the list and try again.`,
  SUBSCRIPTION_PAYMENT_PENDING: msg`The first payment of a subscription is still pending, usually for less than a day. If it expires, try again. If it goes through, the subscription must end first.`,
  BILLING_UNAVAILABLE: msg`Billing is turned off, so the subscription of this workspace cannot be checked. Contact support to delete the workspace.`,

  INCOMPLETE_OAUTH_REQUEST: msg`This app cannot connect, because its request is incomplete.`,
  OAUTH_CLIENT_DISABLED: msg`This app can no longer connect.`,
  TOO_MANY_GEMINI_ACCOUNTS: msg`You’ve connected Gemini from too many Google accounts. Disconnect one first.`,
};

const messages: ReadonlyMap<unknown, ApiMessage> = new Map(
  Object.entries({ ...providerMessages, ...apiMessages }),
);

/** Failures whose English says nothing that helps the user. They get the fallback. */
const unexplained: ReadonlySet<unknown> = new Set<
  ProviderCode | "INTERNAL_SERVER_ERROR"
>([
  "INTERNAL_SERVER_ERROR",
  "AUTHENTICATION_FAILED",
  "FAILED_TO_CREATE_VERIFICATION",
  "FAILED_TO_GET_SESSION",
  "FAILED_TO_VERIFY_REGISTRATION",
  "UNABLE_TO_CREATE_BILLING_PORTAL",
  "UNABLE_TO_CREATE_CUSTOMER",
  "UNABLE_TO_CREATE_SESSION",
]);

/** The fields of an error of Better Auth or tRPC that can say what happened. */
interface ServerError {
  message?: unknown;
  status?: unknown;
  /** Better Auth */
  code?: unknown;
  /** tRPC, whose own `code` tells only the kind of error */
  data?: { code?: unknown; reason?: unknown } | null;
  // Values of some codes
  email?: unknown;
  limit?: unknown;
  retryAfterSeconds?: unknown;
}

/**
 * What an error tells the user: the app's own words if it knows the error, else the
 * server's. The fallback is for an error that says nothing.
 */
export function getUiMessage(
  error: unknown,
  fallback: MessageDescriptor = msg`Something went wrong. Please try again.`,
): UiMessage {
  if (error instanceof UiError) return error.uiMessage;
  if (!(error instanceof Object)) return fallback;

  const serverError: ServerError = error;
  const { message, status, data } = serverError;
  const code =
    serverError.code ??
    data?.reason ??
    data?.code ??
    // Better Auth often sends no code when the session has ended
    (status === 401 ? "UNAUTHORIZED" : undefined);
  if (unexplained.has(code)) return fallback;

  const known = messages.get(code);
  return (
    (typeof known === "function" ? known(serverError) : known) ??
    (typeof message === "string" && message ? message : fallback)
  );
}
