/**
 * Request headers naming the user a request is made for. The API refuses it with
 * a 409 if the session cookie belongs to someone else.
 *
 * Another tab can sign in as another user at any time, and this one learns of it
 * only from its next session request. Until then the cookie would act for them,
 * and their data would be cached under the previous user's key.
 *
 * Always sent: without a known user the empty value matches nobody.
 */
export function forUser(userId: string | undefined) {
  return { "X-User-Id": userId ?? "" };
}
