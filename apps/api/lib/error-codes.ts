/**
 * Our own error codes that the app has a message for. The app imports the type, and its
 * `lib/error-messages.ts` does not compile until each one has its message. Better Auth's
 * `APIError` takes any string, so write `code: "SOLE_OWNER" satisfies ApiErrorCode`.
 */
export type ApiErrorCode =
  | "ANOTHER_USER_SIGNED_IN"
  | "BILLING_DISABLED"
  | "BILLING_ROLE_REQUIRED"
  | "BILLING_UNAVAILABLE"
  | "CHECKOUT_CONFLICT"
  | "INCOMPLETE_OAUTH_REQUEST"
  | "INVALID_ORGANIZATION_SLUG"
  | "INVITATION_NOT_PENDING"
  | "NO_FREE_PLACES"
  | "OAUTH_CLIENT_DISABLED"
  | "ORGANIZATIONS_CHANGED"
  | "RESERVED_ORGANIZATION_SLUG"
  | "SOLE_OWNER"
  | "STRIPE_UPGRADE_FAILED"
  | "SUBSCRIPTION_EXISTS"
  | "SUBSCRIPTION_NOT_ENDABLE"
  | "SUBSCRIPTION_PAYMENT_PENDING"
  | "TOO_MANY_GEMINI_ACCOUNTS"
  | "TOO_MANY_REQUESTS";
