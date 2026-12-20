/**
 * @file Message schemas, shared by the server and its clients. On the wire each
 * message is `{ type, meta, payload }`.
 */

import { message, rpc, z } from "@ws-kit/zod";

/** Health check; the server replies with `Pong`. */
export const Ping = message("PING", { timestamp: z.number().optional() });

export const Pong = message("PONG", { timestamp: z.number().optional() });

/** The server sends the same text back. */
export const Echo = message("ECHO", { text: z.string() });

/** Published to the `notifications` topic. */
export const NotificationMessage = message("NOTIFICATION", {
  level: z.enum(["info", "warning", "error"]),
  message: z.string(),
});

/** Example RPC: a `GET_USER` request answered by `USER`. */
export const GetUser = rpc("GET_USER", { id: z.string() }, "USER", {
  id: z.string(),
  name: z.string(),
  email: z.string().optional(),
});
