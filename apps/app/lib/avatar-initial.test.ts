import { expect, it } from "vitest";

import { getAvatarInitial } from "./avatar-initial";

it.each([
  { name: "alex kim", initial: "A" },
  { name: "  alex kim  ", initial: "A" },
  { name: "👩‍🚀 Alex", initial: "👩‍🚀" },
  { name: "🇫🇷 France", initial: "🇫🇷" },
  { name: "e\u0301lodie", initial: "E\u0301" },
])("gets the initial for $name", ({ name, initial }) => {
  expect(getAvatarInitial(name)).toBe(initial);
});

it.each(["", " \t\n"])("returns no initial for %j", (name) => {
  expect(getAvatarInitial(name)).toBeUndefined();
});
