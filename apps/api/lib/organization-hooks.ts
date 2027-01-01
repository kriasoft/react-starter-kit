/**
 * @file Rules for naming and deleting an organization that Better Auth's plugins
 * do not enforce. See docs/adr/0018-organization-deletion.md and, for the slug,
 * docs/adr/0020-organization-urls.md.
 */

import { subscription, type Database } from "@repo/db";
import {
  getOrganizationSlugError,
  MAX_ORGANIZATION_NAME_LENGTH,
} from "@repo/shared";
import { APIError } from "better-auth/api";
import type { OrganizationOptions } from "better-auth/plugins";
import { eq } from "drizzle-orm";
import type Stripe from "stripe";

import type { ApiErrorCode } from "./error-codes";
import { findOrganizationPlan } from "./plans";
import { expireCheckouts, listOpenSubscriptionCheckouts } from "./stripe";

type OrganizationHooks = NonNullable<OrganizationOptions["organizationHooks"]>;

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

/** The plugin accepts any slug. */
function assertValidSlug(slug: string | undefined) {
  // An update without a slug keeps the stored one, even if it breaks the rule
  if (slug === undefined) return;
  const error = getOrganizationSlugError(slug) satisfies
    | { code: ApiErrorCode }
    | undefined;
  if (error) throw new APIError("BAD_REQUEST", error);
}

/** `stripeClient` is undefined while billing is off. */
export function organizationHooks(
  db: Database,
  stripeClient: Stripe | undefined,
) {
  return {
    beforeCreateOrganization: async ({ organization }) => {
      assertValidName(organization.name);
      assertValidSlug(organization.slug);
    },
    beforeUpdateOrganization: async ({ organization }) => {
      assertValidName(organization.name);
      assertValidSlug(organization.slug);
    },
    // The Stripe plugin runs this before its own check for a live subscription, which
    // leaves out `incomplete`. A failure stops the deletion.
    beforeDeleteOrganization: async ({ organization }) => {
      if (stripeClient) {
        const customer: unknown = organization.stripeCustomerId;
        if (typeof customer === "string") {
          await expireCheckouts(
            stripeClient,
            await listOpenSubscriptionCheckouts(stripeClient, customer),
          );
          const { data: incomplete } = await stripeClient.subscriptions.list({
            customer,
            status: "incomplete",
            limit: 1,
          });
          if (incomplete.length > 0) {
            throw new APIError("BAD_REQUEST", {
              code: "SUBSCRIPTION_PAYMENT_PENDING" satisfies ApiErrorCode,
              message:
                "The first payment of a subscription is still pending, usually for less than a day. If it expires, try again. If it goes through, the subscription must end first.",
            });
          }
        }
        return;
      }
      // The plugin is absent while billing is off, but Stripe goes on charging
      const { subscription } = await findOrganizationPlan(db, organization.id);
      if (subscription) {
        throw new APIError("BAD_REQUEST", {
          code: "BILLING_UNAVAILABLE" satisfies ApiErrorCode,
          message:
            "Billing is turned off, so the subscription of this workspace cannot be checked. Contact support to delete the workspace.",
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
