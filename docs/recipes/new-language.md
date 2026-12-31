# Add a Language

This recipe adds Polish to the app. No component changes. [Text & Languages](../frontend/i18n.md) has the rules for the text itself, and [what stays in English](../frontend/i18n.md#what-stays-in-english).

## 1. Create the catalog

In `apps/app/lingui.config.ts`, add the [language tag](https://www.w3.org/International/questions/qa-choosing-language-tags):

```diff
-  locales: ["en"],
+  locales: ["en", "pl"],
```

```bash
bun i18n:extract
```

This creates `apps/app/locales/pl.po`, with every message and an empty translation. If `bun dev` is running, restart it: it reads the list of languages only at startup, and shows a new one in English until then.

## 2. Translate it

Fill in each `msgstr`, by hand, with a PO editor or a translation service:

```po
msgid "Use the 6-digit code for <0>{email}</0>"
msgstr "Dla <0>{email}</0> wpisz 6-cyfrowy kod"

msgid "{total, plural, one {# member} other {# members}}"
msgstr "{total, plural, one {# członek} few {# członkowie} many {# członków} other {# członka}}"
```

Keep the `{names}` and the `<0>tags</0>`, in any order. Give a plural [the forms of your language](https://www.unicode.org/cldr/charts/latest/supplemental/language_plural_rules.html), not those of English.

An empty `msgstr` shows the English text. So does a message whose English or context you change later: it counts as a new one, and `i18n:extract` removes the old translation. Translate plurals first: an English one that is shown instead takes its form from your language’s rules, such as “21 member” in Russian.

Then run `bun i18n:extract` again, and commit the catalogs. It writes them in the one format that `i18n:check` accepts, whatever your editor or service made of it.

To let no translation go missing, make the check in `apps/app/package.json` strict:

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

And choose the language in `apps/app/index.tsx`, before the app renders. The unit tests do not run this file, so they stay in English, whose text they assert:

```diff
+i18n.activate("pl");
+
 const container = document.getElementById("root");
```

`<html lang>`, the document title and what is already on screen follow each `activate()`, so a language menu only has to call it. How to choose at startup is up to your product: a saved setting, the browser's `navigator.languages`, or both. Pass only a language you have a catalog for.

The [browser tests](../testing.md#browser-tests) do open the real app, and find things by their English text. If you always start in another language, change that text in `apps/app/e2e/`. If you follow `navigator.languages`, they stay in English, which Playwright’s browser asks for.

With many languages, load each when it is needed instead of all at startup. In `apps/app/index.tsx`, this replaces the activation above, and `lib/i18n.ts` stays as it is:

```ts
const { messages } = await import("./locales/pl.po");
i18n.loadAndActivate({ locale: "pl", messages });
```

Keep it before `root.render()`, or the app shows English first.

## 4. Check it

```bash
bun i18n:check
bun typecheck
bun run test --run
bun app:build
```

Then open the app, and look for text that no longer fits, such as buttons and the sidebar on a narrow screen. Lingui’s [pseudolocalization](https://lingui.dev/guides/pseudolocalization) finds both this and text that skipped translation, before you have a translator. For a language written from right to left, also set `dir` on `<html>`, and check the layout.
