import { beforeEach, describe, expect, it, vi } from "vitest";

import { trpcClient } from "./trpc";

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  // The development logger
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  // One result per procedure in the batch
  fetchMock.mockImplementation((input) =>
    Promise.resolve(
      Response.json(
        new URL(String(input), "http://localhost").pathname
          .split(",")
          .map((_, index) => ({ result: { data: index } })),
      ),
    ),
  );
  return () => vi.unstubAllGlobals();
});

const readBilling = (userId: string | undefined) =>
  trpcClient.billing.subscription.query(
    { organizationId: "org_1" },
    { context: { userId } },
  );
const readPublic = () => trpcClient.config.socialProviders.query();

const sentUserIds = () =>
  fetchMock.mock.calls.map(([, init]) =>
    new Headers(init?.headers).get("X-User-Id"),
  );

describe("a batch", () => {
  it.each([
    ["two users", "usr_2"],
    ["a user and an unknown one", undefined],
  ])("for %s is not sent", async (_, other) => {
    const results = await Promise.allSettled([
      readBilling("usr_1"),
      readBilling(other),
    ]);

    expect(results.map(({ status }) => status)).toEqual([
      "rejected",
      "rejected",
    ]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("for one user takes public procedures along", async () => {
    await expect(
      Promise.all([readPublic(), readBilling("usr_1"), readBilling("usr_1")]),
    ).resolves.toEqual([0, 1, 2]);
    expect(sentUserIds()).toEqual(["usr_1"]);
  });

  it("of public procedures names nobody", async () => {
    await readPublic();
    expect(sentUserIds()).toEqual([null]);
  });

  it("sends an empty user ID when the user is unknown", async () => {
    await readBilling(undefined);
    expect(sentUserIds()).toEqual([""]);
  });
});
