# ADR-0034 The app's text goes through Lingui, in English only

## Context

Most projects that start here never leave English, and a second language is expensive to add later: text sits in JSX, in state, in lookup tables and in sentences built from pieces, which no translation can reorder.

## Decision

Every text of `apps/app` is a [Lingui](https://lingui.dev) message, written in English where it is used. The kit ships the English catalog, `apps/app/locales/en.po`, and activates it at startup in `lib/i18n.ts`. A language is one more catalog and its activation ([recipe](../recipes/new-language.md)); no component changes.

- **IDs come from the text.** Nobody invents or looks up keys, and changed English, or a changed context, counts as a new message, so a translation cannot silently say something else.
- **The catalogs are committed and checked.** A production build keeps only the IDs, so a message missing from the catalog would show as its ID, such as `xGVfLh`. The app's `build` therefore runs `i18n:check` first, also for a deploy that skips CI. Development and tests keep the English text and hide this mistake.
- **State holds messages, not translated text**: a `UiMessage` in `lib/i18n.ts`. What is already on screen then follows a change of language, and a plain string is always the API's or a user's.
- **In English, the browser formats dates**, so people outside the US see theirs. In another language, that language does.

The API's messages, emails, the marketing site and the shared packages stay in English and outside of this. So do detecting, choosing and storing a language: they depend on the product, and with one language there is nothing to choose.

## Alternatives

- **Keys, such as `t("billing.title")`** – hide the text from whoever reads the component, and most readers never need a second language.
- **Plain English, until a project needs more** – leaves each project to find every text and every sentence built from pieces.
- **Compiled catalogs in the repository** – one more generated file per language. The Vite plugin compiles the `.po` files.
- **An ignored English catalog, extracted at build time** – nothing to commit or merge, but translations need it as their source, and development and tests would have to extract first.

## Consequences

Changing text means running `bun i18n:extract` and committing the catalog. The app loads Lingui's runtime and the English catalog at startup, also when it never gets another language.
