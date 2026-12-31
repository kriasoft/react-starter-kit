# Add a Language

This recipe adds Polish to the app, without changing a component. Some text, such as the API's messages, [stays in English](../frontend/i18n.md#what-stays-in-english).

## 1. Create the catalog

In `apps/app/lingui.config.ts`, add the [language tag](https://www.w3.org/International/questions/qa-choosing-language-tags):

```diff
-  locales: ["en"],
+  locales: ["en", "pl"],
```

```bash
bun i18n:extract
```

This creates `apps/app/locales/pl.po`, with an empty translation for every message. If `bun dev` is running, restart it: it reads the list of languages only at startup.

## 2. Translate it

Fill in each `msgstr`, by hand, with a PO editor or a translation service:

```po
msgid "Use the 6-digit code for <0>{email}</0>"
msgstr "Dla <0>{email}</0> wpisz 6-cyfrowy kod"

msgid "{total, plural, one {# member} other {# members}}"
msgstr "{total, plural, one {# członek} few {# członkowie} many {# członków} other {# członka}}"
```

Keep the `{names}` and the `<0>tags</0>`, in any order. `{organizationLabel}` is the name of a workspace. Give a plural [the forms of your language](https://www.unicode.org/cldr/charts/latest/supplemental/language_plural_rules.html), not those of English.

Then run `bun i18n:extract` again, which restores the format that `i18n:check` expects, and commit the catalogs.

A message without a translation shows in English. That includes one whose English text or context you change later: it counts as new, and `i18n:extract` removes the old translation. To make the build and CI fail on a missing translation, extend the check in `apps/app/package.json`:

```diff
-    "i18n:check": "lingui check sync --clean --overwrite",
+    "i18n:check": "lingui check sync --clean --overwrite && lingui check missing",
```

## 3. Activate it

Load the catalog in `apps/app/lib/i18n.ts`:

```diff
 import { messages as en } from "../locales/en.po";
+import { messages as pl } from "../locales/pl.po";

-i18n.load({ en });
+i18n.load({ en, pl });
```

Then choose the language in `apps/app/index.tsx`, before the app renders. Do it there and not in `lib/i18n.ts`, which the unit tests also load: they expect English.

```diff
+i18n.activate("pl");
+
 const container = document.getElementById("root");
```

To offer several languages, take the one to start with from a saved setting, the browser's `navigator.languages`, or both. Pass only a language you have a catalog for. A language menu only has to call `i18n.activate()`: the page, its title and `<html lang>` follow.

### Load languages on demand (optional)

With many languages, load only English and the one in use. Leave `lib/i18n.ts` as it was, and replace the activation in `apps/app/index.tsx`:

```ts
try {
  const { messages } = await import("./locales/pl.po");
  i18n.loadAndActivate({ locale: "pl", messages });
} catch (error) {
  console.error(error); // The app still works, in English
}
```

Keep it before `root.render()`, or the app shows English first. Without the `catch`, a catalog that fails to load would leave the page blank.

## 4. Check it

```bash
bun typecheck
bun run test --run
bun app:build   # Checks the catalogs first
```

The [browser tests](../testing.md#browser-tests) find things by their English text. They keep working if the app follows `navigator.languages`, because their browser asks for English. If the app always starts in another language, change the text in `apps/app/e2e/`.

Then open the app, and look for text that no longer fits, such as in buttons and in the sidebar. For a language written from right to left, also set `dir` on `<html>`.

To find such problems before you have a translation, use Lingui's [pseudolocalization](https://lingui.dev/guides/pseudolocalization). It also shows text that skips translation.
