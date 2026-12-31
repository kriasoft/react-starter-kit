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

Keep the `{names}` and the `<0>tags</0>`, in any order, and the keys of a `select`, such as `admin`. `{organizationLabel}` is the name of a workspace. Give a plural [the forms of your language](https://www.unicode.org/cldr/charts/latest/supplemental/language_plural_rules.html), not those of English.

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

### Offer several languages (optional)

To let people choose, list the languages in a new `apps/app/lib/locale.ts`, which also remembers the choice:

```ts
import { i18n } from "./i18n";

/** Each language in its own words, for people who cannot read the current one. */
export const LOCALES = [
  { code: "en", name: "English" },
  { code: "pl", name: "Polski" },
] as const;

type Locale = (typeof LOCALES)[number]["code"];

export function setLocale(locale: Locale) {
  i18n.activate(locale);
  try {
    localStorage.setItem("locale", locale);
  } catch {
    // The browser denies storage: the choice lasts until a reload
  }
}

export function startLocale() {
  i18n.activate(getSavedLocale() ?? "en");
}

function getSavedLocale(): Locale | undefined {
  try {
    const saved = localStorage.getItem("locale");
    return LOCALES.find(({ code }) => code === saved)?.code;
  } catch {
    return undefined;
  }
}
```

In `apps/app/index.tsx`, call it instead of `i18n.activate("pl")`, before the router is created:

```diff
 import { i18n } from "./lib/i18n";
+import { startLocale } from "./lib/locale";

+startLocale();
+
 const router = createRouter({
```

Then add a menu that shows `LOCALES` and calls `setLocale(code)`. The page, its title and `<html lang>` follow. The current language is `i18n.locale`, with `i18n` from `useLingui()`.

The app starts in English until someone chooses. To go by the browser instead, look for the first of `navigator.languages` that you have, where `pl-PL` counts as `pl`, before you fall back to `"en"`.

Add `locale` to [Personal Data](../security/personal-data.md), in both places that list `theme`.

### Load languages on demand (optional)

With many languages, load only English and the one in use. Take the others out of `lib/i18n.ts` again, and change `lib/locale.ts`:

```diff
-export function setLocale(locale: Locale) {
-  i18n.activate(locale);
+export async function setLocale(locale: Locale) {
+  await activate(locale);
   try {
     localStorage.setItem("locale", locale);
   } catch {
     // The browser denies storage: the choice lasts until a reload
   }
 }

-export function startLocale() {
-  i18n.activate(getSavedLocale() ?? "en");
+export async function startLocale() {
+  try {
+    await activate(getSavedLocale() ?? "en");
+  } catch (error) {
+    console.error(error); // The app still works, in English
+  }
 }
+
+async function activate(locale: Locale) {
+  if (locale === "en") return i18n.activate(locale);
+  const { messages } = await import(`../locales/${locale}.po`);
+  i18n.loadAndActivate({ locale, messages });
+}
```

In `index.tsx`, write `await startLocale()`, or the app shows English first. In the menu, disable the choices until `setLocale()` is done, and show an error if it fails: the language stays as it was.

## 4. Check it

```bash
bun typecheck
bun run test --run
bun app:build   # Checks the catalogs first
```

The [browser tests](../testing.md#browser-tests) find things by their English text. They keep working if the app starts in English or follows `navigator.languages`, because their browser asks for English. If the app always starts in another language, change the text in `apps/app/e2e/`.

Then open the app, and look for text that no longer fits, such as in buttons and in the sidebar. For a language written from right to left, also set `dir` on `<html>`.

To find such problems before you have a translation, use Lingui's [pseudolocalization](https://lingui.dev/guides/pseudolocalization). It also shows text that skips translation.

## 5. Translate the marketing site (optional)

Lingui cannot extract text from the `.astro` files of `apps/site`. Keep the text of each language in a typed object instead, such as in `apps/site/copy.ts`. `bun typecheck` then finds what is missing, but not what is outdated:

```ts
const en = {
  title: "Build faster",
  description: "Everything an app needs",
};
const pl: typeof en = {
  title: "Buduj szybciej",
  description: "Wszystko, czego potrzebuje aplikacja",
};

export const copy = { en, pl };
```

Give each language its own URLs, with [Astro's i18n routing](https://docs.astro.build/en/guides/internationalization/). In `astro.config.mjs`:

```js
i18n: { locales: ["en", "pl"], defaultLocale: "en" },
```

English stays at `/`, where `pages/index.astro` picks its text by the URL:

```astro
---
import { copy } from "#copy.ts";
import BaseLayout from "#layouts/BaseLayout.astro";

const text = copy[Astro.currentLocale === "pl" ? "pl" : "en"];
---

<BaseLayout title={text.title} description={text.description}>
  <h1>{text.title}</h1>
</BaseLayout>
```

Polish is at `/pl`, where `pages/pl/index.astro` shows the same page:

```astro
---
import Home from "../index.astro";
---

<Home />
```

In `layouts/BaseLayout.astro`:

- Set `<html lang={Astro.currentLocale}>`
- For search engines, list all versions of the page, itself included, as `<link rel="alternate" hreflang="pl" href="…">` with absolute URLs
- For people, link to the other language. Get the links to translated pages from `getRelativeLocaleUrl()` in `astro:i18n`; a page without a file in `pages/pl/` is a 404 there

Two letters are too short for an organization's slug, but a longer code, such as `fil` or `pt-br`, could be one. Add it to `RESERVED_SLUGS` in `packages/shared/organization-slug.ts`, after you [look for an organization that has it](../auth/organizations.md#slugs).

To open the app in the language of the site, link to `/login?lang=pl` and `/signup?lang=pl`, and let `startLocale()` prefer a valid `lang` to the saved choice, and save it with `setLocale()`.
