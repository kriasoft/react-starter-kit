import { describe, expect, it } from "vitest";

import { assignableRoles, canManage, hasRole } from "./member-roles";

describe("hasRole", () => {
  it("reads a comma-separated role list", () => {
    expect(hasRole("owner,admin", "admin")).toBe(true);
    expect(hasRole("owner, admin", "admin")).toBe(true);
    expect(hasRole("member", "admin")).toBe(false);
    expect(hasRole(undefined, "member")).toBe(false);
  });
});

describe("assignableRoles", () => {
  it("offers nothing to a member or to someone outside the team", () => {
    expect(assignableRoles("member", "member", false)).toEqual([]);
    expect(assignableRoles(undefined, "member", false)).toEqual([]);
    expect(canManage("member")).toBe(false);
  });

  it("lets an admin give admin or member, but not touch an owner", () => {
    expect(assignableRoles("admin", "member", false)).toEqual([
      "admin",
      "member",
    ]);
    expect(assignableRoles("admin", "owner", false)).toEqual([]);
  });

  it("lets an owner give any role to a member", () => {
    expect(assignableRoles("owner", "member", false)).toEqual([
      "owner",
      "admin",
      "member",
    ]);
  });

  it("lets an owner change another owner, but not step down as the last one", () => {
    expect(assignableRoles("owner", "owner", false)).toEqual([
      "owner",
      "admin",
      "member",
    ]);
    expect(assignableRoles("owner", "owner", true)).toEqual([]);
  });
});
