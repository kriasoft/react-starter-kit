import { findOrganizationsForDeletion } from "../lib/account-deletion.js";
import { protectedProcedure, router } from "../lib/trpc.js";

export const accountRouter = router({
  // What the page shows before the user confirms. `/api/auth/delete-user` decides.
  deletionPreview: protectedProcedure.query(async ({ ctx }) => {
    const { blocking, deletable, hasShared } =
      await findOrganizationsForDeletion(ctx.db, ctx.user.id);
    const summarize = ({ id, name, slug }: (typeof blocking)[number]) => ({
      id,
      name,
      slug,
    });
    return {
      blocking: blocking.map(summarize),
      deletable: deletable.map(summarize),
      hasShared,
    };
  }),
});
