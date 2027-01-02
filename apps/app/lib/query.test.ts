import { expect, it, vi } from "vitest";

import { queryClient } from "./query";

it("logs every failure, also of a mutation with its own onError", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const error = new Error("Not on Sundays");
  const fail = () => Promise.reject(error);

  await expect(
    queryClient.query({ queryKey: ["failing"], queryFn: fail }),
  ).rejects.toThrow(error);
  expect(log).toHaveBeenLastCalledWith("Query failed:", error);

  const onError = vi.fn();
  const mutation = queryClient
    .getMutationCache()
    .build(queryClient, { mutationFn: fail, onError });
  await expect(mutation.execute(undefined)).rejects.toThrow(error);
  expect(onError).toHaveBeenCalled();
  expect(log).toHaveBeenLastCalledWith("Mutation failed:", error);
});
