import {
  focusManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { billingQueryKey, useBillingQuery } from "./billing";
import type { TenantScope } from "./session";

type TrpcModule = typeof import("../trpc");

const { query } = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock(import("../trpc"), () => ({
  trpcClient: {
    billing: { subscription: { query } },
  } as unknown as TrpcModule["trpcClient"],
}));

beforeEach(() => {
  query.mockReset();
});

function setup(
  initialProps: TenantScope,
  queryClient = new QueryClient({
    // As fresh as other queries, and retries without the backoff
    defaultOptions: { queries: { staleTime: 120_000, retryDelay: 0 } },
  }),
) {
  const hook = renderHook((scope: TenantScope) => useBillingQuery(scope), {
    initialProps,
    wrapper: ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client: queryClient }, children),
  });
  return { queryClient, ...hook };
}

const forbidden = { data: { httpStatus: 403 } };
const anotherUser = { data: { httpStatus: 409 } };

describe("useBillingQuery", () => {
  it.each(["org-1", null])(
    "never shows one user the billing another user loaded: %s",
    async (organizationId) => {
      query.mockResolvedValueOnce({ canManage: true });
      const { result, rerender } = setup({ userId: "user-1", organizationId });
      await waitFor(() => expect(result.current.data?.canManage).toBe(true));

      const response = Promise.withResolvers<{ canManage: boolean }>();
      query.mockReturnValueOnce(response.promise);
      rerender({ userId: "user-2", organizationId });
      expect(result.current.data).toBeUndefined();

      response.resolve({ canManage: false });
      await waitFor(() => expect(result.current.data?.canManage).toBe(false));
      expect(query).toHaveBeenLastCalledWith(
        { organizationId },
        { context: { userId: "user-2" } },
      );
    },
  );

  it("requests the organization it caches the answer under", async () => {
    query.mockImplementation(({ organizationId }) =>
      Promise.resolve({ plan: organizationId ?? "personal" }),
    );
    const { result, rerender } = setup({
      userId: "user-1",
      organizationId: "org-1",
    });
    await waitFor(() => expect(result.current.data?.plan).toBe("org-1"));
    rerender({ userId: "user-1", organizationId: "org-2" });
    await waitFor(() => expect(result.current.data?.plan).toBe("org-2"));
    rerender({ userId: "user-1" });
    await waitFor(() => expect(result.current.data?.plan).toBe("personal"));
  });

  it("requests nothing without a user", () => {
    const { result } = setup({ organizationId: "org-1" });
    expect(result.current.fetchStatus).toBe("idle");
    expect(query).not.toHaveBeenCalled();
  });

  it.each([
    ["lost access", forbidden],
    ["another user", anotherUser],
  ])("reports %s on return to the tab, without retrying", async (_, error) => {
    query.mockResolvedValueOnce({ plan: "pro" });
    const { result } = setup({ userId: "user-1", organizationId: "org-1" });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    query.mockRejectedValue(error);
    // The user comes back to this browser tab
    act(() => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(query).toHaveBeenCalledTimes(2);
  });

  it("asks again when mounted with cached data", async () => {
    const scope = { userId: "user-1", organizationId: "org-1" };
    query.mockResolvedValueOnce({ plan: "pro" });
    const { result, unmount, queryClient } = setup(scope);
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    unmount();

    query.mockRejectedValue(forbidden);
    const { result: remounted } = setup(scope, queryClient);
    await waitFor(() => expect(remounted.current.isError).toBe(true));
  });

  it("refetches under the prefix for bulk invalidation", async () => {
    query.mockResolvedValueOnce({ plan: "free" });
    const { result, queryClient } = setup({ userId: "user-1" });
    await waitFor(() => expect(result.current.data?.plan).toBe("free"));

    query.mockResolvedValueOnce({ plan: "pro" });
    await act(() =>
      queryClient.invalidateQueries({ queryKey: billingQueryKey }),
    );
    await waitFor(() => expect(result.current.data?.plan).toBe("pro"));
  });
});
