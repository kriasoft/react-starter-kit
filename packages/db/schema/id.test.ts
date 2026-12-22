import { describe, expect, it } from "vitest";

import { type AuthModel, newAuthId, newId } from "./id";

describe("newId", () => {
  it("returns the prefix and a 16-character lowercase base36 body", () => {
    expect(newId("upl")).toMatch(/^upl_[a-z0-9]{16}$/);
  });

  it.each(["up", "upld", "UPL", "u_l"])(
    "rejects the invalid prefix %j",
    (prefix) => {
      expect(() => newId(prefix)).toThrow(/3 lowercase letters/);
    },
  );
});

describe("newAuthId", () => {
  it("maps a model to its prefix", () => {
    expect(newAuthId("user")).toMatch(/^usr_[a-z0-9]{16}$/);
    expect(newAuthId("account")).toMatch(/^idn_[a-z0-9]{16}$/);
  });

  it.each(["unknown", "toString", "constructor"])(
    "rejects the unknown model %j",
    (model) => {
      expect(() => newAuthId(model as AuthModel)).toThrow(/Unknown auth model/);
    },
  );
});
