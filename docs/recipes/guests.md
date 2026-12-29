# Add Guest Sessions

Every session belongs to someone who proved an email address or used Google or a passkey ([ADR-0030](../adr/0030-no-guests-by-default.md)). This recipe adds guests, for a product that people should try before they sign up. It uses Better Auth's [anonymous plugin](https://www.better-auth.com/docs/plugins/anonymous): a guest is a `user` row with a session, deleted when they sign in for real.

If a trial needs no identity on the server, keep drafts in the browser or show sample data instead. That leaves no accounts to limit or clean up.

Guests stay out of `protectedProcedure` and the app's pages, except for what you open to them.

## 1. Turn it on in the API

Add the column to `user` in `packages/db/schema/user.ts`:

```ts
isAnonymous: boolean().default(false).notNull(),
```

Then create the migration and apply it:

```bash
bun db:generate --name add-guests
bun db:migrate
```

In `apps/api/lib/auth.ts`, import `anonymous` from `better-auth/plugins` and add it to `plugins`. Guests must not own an organization, which would be left without an owner when they are deleted:

```diff
-      // Not `anonymous()`: a session has to prove who someone is (ADR-0030). To add
-      // guests, see docs/recipes/guests.md.
+      anonymous(),
       organization({
+        allowUserToCreateOrganization: (user) => !user.isAnonymous,
```

In the same file, keep the marketing page at `/` for guests, and give the API's user type the new field:

```diff
-        if (ctx.context.newSession) {
+        if (ctx.context.newSession && !ctx.context.newSession.user.isAnonymous) {
```

```diff
-export type AuthUser = SessionResponse["user"];
+export type AuthUser = SessionResponse["user"] & { isAnonymous?: boolean };
```

In `apps/api/lib/rate-limit.ts`, add the endpoint to `CLIENT_LIMITED_PATHS`. Nothing else limits how many guests a client creates:

```diff
+  "/sign-in/anonymous",
   "/sign-in/email-otp",
```

Add it to the table of limited endpoints in `apps/api/lib/client-limit.test.ts` too:

```diff
+  ["POST", "/sign-in/anonymous"],
   ["POST", "/sign-in/email-otp"],
```

## 2. Keep guests out by default

In `apps/api/lib/trpc.ts`, rename `protectedProcedure` to `guestProcedure`, and add a new `protectedProcedure` below it. Every procedure built on it then refuses guests:

```ts
/** For users only. `guestProcedure` also admits guests. */
export const protectedProcedure = guestProcedure.use(({ ctx, next }) => {
  if (ctx.user.isAnonymous) {
    throw new TRPCError({
      code: "UNAUTHORIZED",
      message: "Authentication required",
    });
  }
  return next();
});
```

Better Auth's own endpoints, such as `/update-user`, still accept a guest's session. They have their own access rules, so review them separately.

In `apps/app/lib/auth.ts`, import `anonymousClient` from `better-auth/client/plugins` and add `anonymousClient()` to `plugins`. In `apps/app/lib/queries/session.ts`, make the route guards treat a guest as signed out. The login page then opens for them instead of sending them back:

```diff
 ): session is SessionData {
-  return session?.user != null && session?.session != null;
+  return (
+    session?.user != null &&
+    session?.session != null &&
+    !session.user.isAnonymous
+  );
 }
```

The client's user type now has `isAnonymous`, so add `isAnonymous: false` to `alex` in `apps/app/components/account/account-cards.test.tsx`.

In `apps/api/lib/auth.test.ts`, replace the test "has no guest sign-in" with:

```ts
it("keeps guests out, and deletes them when they sign in", async () => {
  const auth = createAuth(db, env);
  const app = createApp(() => ({ db, auth }));
  const request = (path: string, cookie = "", body?: object) =>
    app.request(
      `${env.APP_ORIGIN}/api${path}`,
      {
        method: body ? "POST" : "GET",
        headers: {
          "content-type": "application/json",
          origin: env.APP_ORIGIN,
          cookie,
        },
        body: JSON.stringify(body),
      },
      env,
    );
  const guest = await request("/auth/sign-in/anonymous", "", {});
  expect(guest.status).toBe(200);
  const cookie = guest.headers.getSetCookie()[0].split(";")[0];

  expect((await request("/trpc/invitation.listReceived", cookie)).status).toBe(
    401,
  );
  const organization = { name: "Acme", slug: "acme" };
  expect(
    (await request("/auth/organization/create", cookie, organization)).status,
  ).toBe(403);

  const body = await getSignInBody(auth, "a@example.com", "A");
  const signIn = await request("/auth/sign-in/email-otp", cookie, body);
  expect(signIn.status).toBe(200);
  expect(await db.query.user.findMany()).toMatchObject([
    { email: "a@example.com" },
  ]);
});
```

## 3. Let guests work

- **API:** use `guestProcedure` for what guests may do, and scope it by `ctx.user.id`. Organization data stays behind `organizationProcedure`.
- **App:** put their page in `(auth)`, because `(app)` and `(setup)` send guests to the login page. For a new top-level URL, follow [Pages outside an organization](./new-page.md#5-pages-outside-an-organization-optional): it needs `APP_PATHS` and `RESERVED_SLUGS`, and no workspace may already have it as its slug.
- **Session:** read it with `useSessionQuery()` and key queries by its user ID. `isValidSession()` is false for guests, and `useTenantScope()` needs an organization.

Create the guest when they start something, not on page load, or every visitor and crawler becomes a user. Disable the button while this runs, or two quick clicks can start two sessions. Check for a session first, because a guest session replaces that of a signed-in user:

```ts
const session = await queryClient.query({
  ...sessionQueryOptions(),
  staleTime: 0, // Another tab can have signed in
});
let userId = session?.user.id;
if (!userId) {
  const { data, error } = await auth.signIn.anonymous();
  if (error) throw error;
  userId = data.user.id;
  await queryClient.invalidateQueries({ queryKey: sessionQueryKey });
}
// Pass `{ context: { userId } }` to the tRPC call that follows
```

To let them sign up, link to `/signup` or `/login` with a `returnTo`. Don't use `SignInAgain` or sign them out first: without the guest's session, nothing links them to their account.

## 4. Keep their data

When a guest signs in, Better Auth deletes their `user` row, and with it every row that references it with `onDelete: "cascade"`. Move what they should keep in `onLinkAccount`, which runs first. For example, with a table `draft` of your own, replace `anonymous()` from step 1, and import `eq` from `drizzle-orm`:

```ts
anonymous({
  onLinkAccount: async ({ anonymousUser, newUser }) => {
    await db
      .update(Db.draft)
      .set({ userId: newUser.user.id })
      .where(eq(Db.draft.userId, anonymousUser.user.id));
  },
}),
```

If it throws, the sign-in fails and the guest stays, so make several writes in one transaction. Throw a plain `Error`, not an `APIError`, with which Better Auth would still send the new session's cookie and strand the guest's data. The account can be an old one with data of its own, so decide what happens when both have some.

## Before you launch

- **Delete abandoned guests.** Nothing removes those who never sign in. Run this on a schedule, once you have decided that their data can go. A guest whose session has expired cannot return to it, as long as you don't offer guests passkeys:

  ```sql
  DELETE FROM "user"
  WHERE is_anonymous
    AND created_at < now() - interval '7 days'
    AND NOT EXISTS (
      SELECT FROM session WHERE user_id = "user".id AND expires_at > now()
    );
  ```

- **Limit what a guest can cost you**, such as storage or calls to a paid API. The [limit per client](../auth/index.md#rate-limiting) still admits 60 new guests every 10 minutes.
- Update [Accounts & Sign-in](../features/accounts.md) and [ADR-0030](../adr/0030-no-guests-by-default.md).
