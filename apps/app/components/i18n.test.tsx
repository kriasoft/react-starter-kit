/** @file A change of language while the app is open, with a few messages in Polish, whose plurals have more forms than English. */

import type { MessageDescriptor } from "@lingui/core";
import { msg, plural } from "@lingui/core/macro";
import { act, screen, within } from "@testing-library/react";
import { expect, it, onTestFinished } from "vitest";

import { formatDate } from "#lib/format-date";
import { i18n } from "#lib/i18n";

import { renderApp, server } from "./test-app";

/** Takes the English message as the app has it, because its ID comes from the text. */
function switchToPolish(translations: [MessageDescriptor, string][]) {
  onTestFinished(() => act(() => i18n.activate("en")));
  act(() =>
    i18n.loadAndActivate({
      locale: "pl",
      messages: Object.fromEntries(
        translations.map(([{ id }, translation]) => [id, translation]),
      ),
    }),
  );
}

it("reads English from the catalog", () => {
  // By the ID alone, as in production. With the message, Lingui hides a missing catalog.
  expect(i18n._(msg`Members`.id)).toBe("Members");
});

it("formats dates as the language does, not the browser", () => {
  const date = new Date(2030, 0, 5);
  switchToPolish([]);
  expect(formatDate(i18n, date)).toBe(
    date.toLocaleDateString("pl", { dateStyle: "medium" }),
  );
});

it("translates an open page: its title, text, accessible names and errors", async () => {
  server.pending = [{ id: "inv_1", email: "jane@example.com", isUsable: true }];
  const { user } = await renderApp();
  const input = await screen.findByRole("textbox", { name: "Email address" });
  await user.type(input, "jane@example.com{Enter}");
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "User is already invited to this workspace.",
  );
  expect(document.documentElement.lang).toBe("en");

  const recipient = "";
  const total = 0;
  const limit = 0;
  switchToPolish([
    [msg`Members`, "Członkowie"],
    [msg`Email address`, "Adres e-mail"],
    [
      msg`User is already invited to this workspace.`,
      "Ta osoba ma już zaproszenie.",
    ],
    [
      msg`Cancel invitation to ${recipient}`,
      "Anuluj zaproszenie dla {recipient}",
    ],
    [
      msg`${total} of ${plural(limit, { one: "# member", other: "# members" })}`,
      "{total} z {limit, plural, one {# członka} few {# członków} many {# członków} other {# członka}}",
    ],
  ]);

  expect(document.documentElement.lang).toBe("pl");
  expect(document.title).toMatch(/^Członkowie – /);
  expect(
    screen.getByRole("heading", { level: 1, name: "Członkowie" }),
  ).toBeVisible();
  expect(
    within(screen.getByRole("complementary", { hidden: true })).getByRole(
      "link",
      { name: "Członkowie", hidden: true },
    ),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("button", {
      name: "Anuluj zaproszenie dla jane@example.com",
    }),
  ).toBeVisible();
  expect(screen.getByText("2 z 5 członków")).toBeVisible();
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Ta osoba ma już zaproszenie.",
  );
  // What the user typed stays
  expect(screen.getByRole("textbox", { name: "Adres e-mail" })).toHaveValue(
    "jane@example.com",
  );
});
