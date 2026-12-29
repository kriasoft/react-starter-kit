/** @file What the auth client makes of the API's JSON: dates only in date fields. */

import { expect, it } from "vitest";

import { alex, server } from "#components/test-app";

import { auth } from "./auth";
import { forUser } from "./for-user";

const name = "2026-12-25T12:00:00Z";
const createdAt = "2026-01-05T12:00:00.000Z";

it("keeps a user's name as text, and dates as dates", async () => {
  server.user = { ...alex, name };

  const { data } = await auth.getSession();
  expect(data).toMatchObject({
    user: { name, createdAt: new Date(createdAt) },
    session: { expiresAt: new Date("2030-01-05T12:00:00.000Z") },
  });
});

it("keeps a passkey's name as text, and a time of day in a field named like a date", async () => {
  const passkey = { name, shiftStart: "09:00" };
  server.override = () => Response.json([{ ...passkey, createdAt }]);

  const { data } = await auth.passkey.listUserPasskeys({
    fetchOptions: { headers: forUser(alex.id) },
  });
  expect(data).toEqual([{ ...passkey, createdAt: new Date(createdAt) }]);
});
