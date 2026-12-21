/**
 * @file Types a client infers from. Runtime entry points are `worker.ts` and
 * `server.ts`.
 */

export type { AppRouter } from "./lib/app.js";
// Declaration emit needs both nameable from this entry point, since the app's
// tRPC client infers through them.
export type { HonoEnv, TRPCContext } from "./lib/context.js";
