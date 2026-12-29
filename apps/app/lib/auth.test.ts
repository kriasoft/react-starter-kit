/**
 * @file What the auth client makes of the API's JSON: dates only in date fields, and errors that
 * call an organization a workspace.
 */

import { expect, it } from "vitest";

import { alex, failure, server } from "#components/test-app";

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

it.each([
  {
    code: "YOU_CANNOT_LEAVE_THE_ORGANIZATION_AS_THE_ONLY_OWNER",
    message: "You cannot leave the organization as the only owner",
    shown: "You cannot leave the workspace as the only owner",
  },
  {
    code: "ORGANIZATION_MEMBERSHIP_LIMIT_REACHED",
    message: "Organization membership limit reached",
    shown: "Workspace membership limit reached",
  },
  {
    code: "ORGANIZATION_HAS_ACTIVE_SUBSCRIPTION",
    message: "Cannot delete organization with active subscription",
    shown: "Cannot delete workspace with active subscription",
  },
  // The API's own text for a code of Better Auth
  {
    code: "ORGANIZATION_HAS_ACTIVE_SUBSCRIPTION",
    message: "“Big organization” has a subscription",
    shown: "“Big organization” has a subscription",
  },
  // A provider's text, but not its error
  {
    code: "OTHER",
    message: "Organization not found",
    shown: "Organization not found",
  },
])("shows $code as “$shown”, and keeps the code", async (error) => {
  server.override = () => failure(400, error.code, error.message);

  const { error: received } = await auth.organization.leave({
    organizationId: "org_1",
    fetchOptions: { headers: forUser(alex.id) },
  });
  expect(received).toMatchObject({
    status: 400,
    code: error.code,
    message: error.shown,
  });
});

it("does not reword a successful response", async () => {
  const data = {
    code: "ORGANIZATION_NOT_FOUND",
    message: "Organization not found",
  };
  server.override = () => Response.json(data);

  const response = await auth.$fetch("/any", { headers: forUser(alex.id) });
  expect(response).toEqual({ data, error: null });
});
