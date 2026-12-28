/** @file Keeps an owner in every organization, see docs/adr/0025-account-deletion.md. */

import { member, organization, type Database } from "@repo/db";
import type { BetterAuthOptions } from "better-auth";
import { APIError } from "better-auth/api";
// Only the client entry exports the codes.
import { ORGANIZATION_ERROR_CODES } from "better-auth/client/plugins";
import type { DBAdapter, Where } from "better-auth/types";
import { and, eq, inArray, notExists } from "drizzle-orm";

import { formatError } from "./format-error";

/** Never `db` itself: a lock lasts as long as its transaction. */
type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

/**
 * Until the transaction ends, nobody can join these organizations, and no owner can
 * leave or step down. Queries after this one see what the previous holder changed.
 */
export async function lockOrganizations(tx: Transaction, ids: string[]) {
  await tx
    .select({ id: organization.id })
    .from(organization)
    .where(inArray(organization.id, ids))
    .orderBy(organization.id) // One order for all, or two holders could deadlock
    .for("update");
}

/**
 * Makes the adapter refuse to remove or demote the last owner of an organization.
 *
 * The organization plugin checks this too, but writes later and without a lock. Two
 * owners who leave at once, or one who leaves while the other deletes their account,
 * would both pass. Checked here, at the write, no endpoint can get around it.
 * `deleteMany` is left alone: only deleting an organization uses it on members.
 *
 * It also removes a new organization whose owner cannot be added. The plugin writes
 * the two separately, and the account can be deleted in between.
 *
 * Do not turn on the adapter's `transaction` option: in a transaction Better Auth
 * uses an adapter of its own, which this does not wrap.
 */
export function keepLastOwner(
  db: Database,
  createAdapter: (
    db: Database,
  ) => (options: BetterAuthOptions) => DBAdapter<BetterAuthOptions>,
) {
  return (options: BetterAuthOptions): DBAdapter<BetterAuthOptions> => {
    const adapter = createAdapter(db)(options);
    const { create, delete: remove, update } = adapter;

    const writeMember = <T>(
      where: Where[],
      write: (adapter: DBAdapter<BetterAuthOptions>) => Promise<T>,
    ) =>
      db.transaction(async (tx) => {
        const txAdapter = createAdapter(tx)(options);
        const findTarget = () =>
          txAdapter.findOne<{ organizationId: string; role: string }>({
            model: "member",
            where,
          });
        const found = await findTarget();
        if (!found) return write(txAdapter);

        const { organizationId } = found;
        await lockOrganizations(tx, [organizationId]);
        const target = await findTarget(); // Can have changed before the lock
        const result = await write(txAdapter);
        if (target?.role === "owner") {
          const [owner] = await tx
            .select({ id: member.id })
            .from(member)
            .where(
              and(
                eq(member.organizationId, organizationId),
                eq(member.role, "owner"),
              ),
            )
            .limit(1);
          if (!owner) {
            throw APIError.from(
              "BAD_REQUEST",
              ORGANIZATION_ERROR_CODES.YOU_CANNOT_LEAVE_THE_ORGANIZATION_WITHOUT_AN_OWNER,
            );
          }
        }
        return result;
      });

    const removeIfEmpty = (organizationId: string) =>
      db.transaction(async (tx) => {
        await lockOrganizations(tx, [organizationId]);
        await tx
          .delete(organization)
          .where(
            and(
              eq(organization.id, organizationId),
              notExists(
                tx
                  .select({ id: member.id })
                  .from(member)
                  .where(eq(member.organizationId, organizationId)),
              ),
            ),
          );
      });

    // In place: Better Auth keys its schema check by this object
    return Object.assign(adapter, {
      create: async (data) => {
        try {
          return await create(data);
        } catch (error) {
          if (data.model === "member" && data.data.role === "owner") {
            const id = String(data.data.organizationId);
            // Must not hide why the member could not be added
            await removeIfEmpty(id).catch((e: Error) => {
              console.error(
                `Failed to remove organization ${id}:`,
                formatError(e),
              );
            });
          }
          throw error;
        }
      },
      delete: (data) =>
        data.model === "member"
          ? writeMember(data.where, (tx) => tx.delete(data))
          : remove(data),
      update: (data) =>
        data.model === "member"
          ? writeMember(data.where, (tx) => tx.update(data))
          : update(data),
    } satisfies Pick<
      DBAdapter<BetterAuthOptions>,
      "create" | "delete" | "update"
    >);
  };
}
