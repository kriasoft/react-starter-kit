import { getOrganizationSlugError } from "@repo/core";
import { expect, it } from "vitest";

import { suggestOrganizationSlug } from "./organization-slug";

it.each([
  { name: "Acme Inc.", slug: "acme-inc" },
  { name: "Alex Kim’s organization", slug: "alex-kims-organization" },
  { name: " Café Größe & Söhne ", slug: "cafe-gro-e-sohne" },
  { name: "HP", slug: "hp-org" },
  { name: "Support", slug: "support-org" },
  { name: `${"a".repeat(49)} b`, slug: "a".repeat(49) },
])("suggests $slug for $name", ({ name, slug }) => {
  expect(suggestOrganizationSlug(name)).toBe(slug);
  expect(getOrganizationSlugError(slug)).toBeUndefined();
});

it("suggests nothing for a name it cannot spell", () => {
  expect(suggestOrganizationSlug("東京")).toBe("");
});
