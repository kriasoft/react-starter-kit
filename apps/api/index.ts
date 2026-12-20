/**
 * @file Public surface of the API: the app, and the types a client infers from.
 */

export { default } from "./lib/app.js";
export type { AppRouter } from "./lib/app.js";
// `AppContext` and `TRPCContext` both – declaration emit needs them nameable
// from this entry point, since the app's tRPC client infers through them.
export type * from "./lib/context.js";
