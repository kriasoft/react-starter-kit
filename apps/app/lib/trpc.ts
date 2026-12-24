import type { AppRouter } from "@repo/api";
import {
  createTRPCClient,
  httpBatchLink,
  loggerLink,
  routerType,
  type TRPCLink,
} from "@trpc/client";

import { forUser } from "./for-user";

declare module "@trpc/client" {
  interface OperationContext {
    /** The user a request is made for: see `forUser()`. */
    userId?: string;
  }
}

const links: TRPCLink<AppRouter>[] = [];

if (import.meta.env.DEV) {
  links.push(
    loggerLink({
      enabled: (opts) =>
        (import.meta.env.DEV && typeof window !== "undefined") ||
        (opts.direction === "down" && opts.result instanceof Error),
    }),
  );
}

links.push(
  httpBatchLink({
    // Always same-origin: the vite dev server proxies /api to API_ORIGIN, and
    // in production the site worker forwards it over a service binding.
    url: "/api/trpc",
    headers({ opList }) {
      // One header speaks for the whole batch. Requests for two users can meet
      // in it when the account changes.
      const userIds = new Set(
        opList
          .filter(({ context }) => "userId" in context)
          .map(({ context }) => context.userId),
      );
      if (userIds.size > 1) {
        throw new Error("Requests for different users cannot share a batch");
      }
      return {
        "x-trpc-source": "react-app",
        ...(userIds.size === 1 && forUser([...userIds][0])),
      };
    },
    fetch(url, options) {
      return fetch(url, {
        ...options,
        credentials: "include",
      });
    },
  }),
);

// Query modules in `lib/queries/` wrap this client in `queryOptions()`
// factories, so cache keys and freshness rules live in one place per concern.
export const trpcClient = createTRPCClient({
  router: routerType<AppRouter>(),
  links,
});
