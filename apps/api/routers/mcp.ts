import { z } from "zod";

import { protectedProcedure, router } from "../lib/trpc.js";
import { disconnectMcpClient, listMcpConnections } from "../mcp/grants.js";

/** The caller's own connections. They work with MCP off too, for what is left over. */
export const mcpRouter = router({
  listConnections: protectedProcedure.query(({ ctx }) =>
    listMcpConnections(ctx.db, ctx.user.id),
  ),

  // Does nothing for a connection that is already gone, or someone else's
  disconnect: protectedProcedure
    .input(z.object({ id: z.string().min(1) }))
    .mutation(({ ctx, input }) =>
      disconnectMcpClient(ctx.db, { id: input.id, userId: ctx.user.id }),
    ),
});
