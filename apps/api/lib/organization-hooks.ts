/**
 * @file Rules for naming and deleting an organization that Better Auth's plugins
 * do not enforce. See docs/adr/0018-organization-deletion.md.
 */

import { subscription, type Database } from "@repo/db";
import { APIError } from "better-auth/api";
import type { OrganizationOptions } from "better-auth/plugins";
import { eq } from "drizzle-orm";
import type Stripe from "stripe";

import { findOrganizationPlan } from "./plans";
import { expireSubscriptionCheckouts } from "./stripe";

type OrganizationHooks = NonNullable<OrganizationOptions["organizationHooks"]>;

/** Mirrored by `apps/app/lib/organization-names.ts`. */
const MAX_ORGANIZATION_NAME_LENGTH = 100;

/**
 * The plugin accepts any non-empty name. Refused rather than trimmed: the forms
 * trim already, and when the create hook returns a name, the plugin merges the
 * raw request body back into the organization.
 */
function assertValidName(name: string | undefined) {
  // Absent from an update of other fields
  if (name === undefined) return;
  if (
    !name ||
    name !== name.trim() ||
    name.length > MAX_ORGANIZATION_NAME_LENGTH
  ) {
    throw new APIError("BAD_REQUEST", {
      code: "INVALID_ORGANIZATION_NAME",
      message: `Enter a name of 1 to ${MAX_ORGANIZATION_NAME_LENGTH} characters, with no spaces around it`,
    });
  }
}

/** `stripeClient` is undefined while billing is off. */
export function organizationHooks(
  db: Database,
  stripeClient: Stripe | undefined,
) {
  return {
    beforeCreateOrganization: async ({ organization }) =>
      assertValidName(organization.name),
    beforeUpdateOrganization: async ({ organization }) =>
      assertValidName(organization.name),
    // The Stripe plugin runs this before its own check for a live subscription. A
    // failure stops the deletion.
    beforeDeleteOrganization: async ({ organization }) => {
      if (stripeClient) {
        const customer: unknown = organization.stripeCustomerId;
        if (typeof customer === "string") {
          await expireSubscriptionCheckouts(stripeClient, customer);
        }
        return;
      }
      // The plugin is absent while billing is off, but Stripe goes on charging
      const { subscription } = await findOrganizationPlan(db, organization.id);
      if (subscription) {
        throw new APIError("BAD_REQUEST", {
          code: "BILLING_UNAVAILABLE",
          message:
            "Billing is turned off, so the subscription of this organization cannot be checked. Contact support to delete the organization.",
        });
      }
    },
    // There is no foreign key to cascade. Not earlier: the plugin can still refuse.
    afterDeleteOrganization: async ({ organization }) => {
      await db
        .delete(subscription)
        .where(eq(subscription.referenceId, organization.id));
    },
  } satisfies OrganizationHooks;
}
