import { createRouter, withZod, type Router } from "@ws-kit/zod";

import { Ping, Pong, Echo, GetUser } from "./messages";

/** Stored per connection, as `ctx.data`. */
export interface ConnectionData extends Record<string, unknown> {
  connectedAt?: number;
  userId?: string;
}

/**
 * The application's message handlers. Runtime-neutral: the server adds its own
 * adapter and plugins, such as pub/sub. See `example.ts`.
 */
export function createWsRouter(): Router<ConnectionData> {
  const router = createRouter<ConnectionData>()
    .plugin(withZod())

    .onOpen((ctx) => {
      ctx.assignData({ connectedAt: Date.now() });
      console.log(`[WS] Client connected: ${ctx.clientId}`);
    })

    .onClose((ctx) => {
      const connectedAt = ctx.data.connectedAt ?? Date.now();
      const duration = Math.round((Date.now() - connectedAt) / 1000);
      console.log(
        `[WS] Client disconnected: ${ctx.clientId} after ${duration}s`,
      );
    })

    .onError((error) => {
      console.error("[WS] Error:", error);
    })

    .on(Ping, (ctx) => {
      ctx.send(Pong, { timestamp: Date.now() });
    })

    .on(Echo, (ctx) => {
      ctx.send(Echo, { text: ctx.payload.text });
    })

    .rpc(GetUser, async (ctx) => {
      // Mock response; query the database here.
      ctx.reply({
        id: ctx.payload.id,
        name: `User ${ctx.payload.id}`,
        email: `user-${ctx.payload.id}@example.com`,
      });
    });

  return router;
}
