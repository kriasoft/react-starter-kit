# ADR-0034 The app's text goes through Lingui, in English only

## Context

Most projects that start here never leave English. But a second language is expensive to add later: text sits in JSX, in state and in lookup tables, and sentences are built from pieces, which a translation cannot reorder.

## Decision

The text of `apps/app` is written in English where it is used, in whole sentences, as [Lingui](https://lingui.dev) messages. The kit ships and activates only the English catalog. To [add a language](../recipes/new-language.md) is to add a catalog and activate it, without rewriting components.

- **IDs come from the text.** Nobody invents or looks up keys. Changed English, or a changed context, is a new message, so an old translation cannot silently say something else.
- **The catalogs are committed and checked.** Production code keeps only the IDs, so users would see the ID of a message that is missing from the catalog. Development and most tests hide this mistake, because they fall back to the English in the code. The app's `build` therefore runs `i18n:check` first, also for a deploy that skips CI.
- **State and lookup tables hold messages, not translated text.** They are translated when they show, so what is already on screen follows a change of language.
- **The app words the server's errors, by their code.** The API stays free of Lingui and of the user's language: it sends a stable code, any values the text needs, and English for everyone else, such as logs and other clients. For this, one code has one meaning. An error without words in the app shows a generic text in the user's language. The server's English would tell more at times, but it can also be raw JSON, or call a workspace an organization.
- **In English, the browser formats dates**, because `en` would give everyone the US format. In another language, that language does, so that dates match the sentences around them.

Emails, the marketing site and the shared packages stay in English, and so do [a few texts of the app](../frontend/i18n.md#what-stays-in-english). The kit does not detect, choose or store a language: that depends on the product.

## Alternatives

- **Keys, such as `t("billing.title")`** – hide the text from whoever reads the component, and most readers never need a second language.
- **Plain English, until a project needs more** – leaves each project to find every text and rewrite every sentence built from pieces.
- **A catalog per area** – translates shared messages twice, and moving a component can lose its translations. A project that outgrows one file can still split it without changing components.
- **Lingui in the API** – the API would have to know each user's language, and an error on screen would not follow a change of it.
- **Compiled catalogs in the repository** – one more generated file per language. The Vite plugin compiles the `.po` files.
- **An ignored English catalog, extracted at build time** – nothing to commit or merge, but a new checkout would have to extract before it can run or test the app.

## Consequences

- A change of text needs an updated catalog in the same commit.
- Most errors are worded twice, in the API and in the app. The two need not match, but both have to be true.
- Once there is a second language, even a fixed typo in English discards the translation, and the message shows in English until someone translates it again.
- The app loads Lingui's runtime and the English catalog at startup, also when it never gets another language.
