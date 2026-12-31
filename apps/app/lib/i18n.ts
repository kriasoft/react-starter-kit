/** @file The language of the app. See docs/frontend/i18n.md. */

import { type I18n, i18n, type MessageDescriptor } from "@lingui/core";

import { messages as en } from "../locales/en.po";

i18n.load({ en });

// Follows every later `i18n.activate()` too
i18n.on("change", () => {
  document.documentElement.lang = i18n.locale;
});
i18n.activate("en");

export { i18n };

/**
 * Text to show later, such as an error in state. A descriptor, from `msg`, is
 * translated each time it shows. A string shows as it is, such as an API's message
 * that the app does not know.
 */
export type UiMessage = string | MessageDescriptor;

/** Takes `i18n` from `useLingui()`, so that a new language renders the component again. */
export function translate(i18n: I18n, message: UiMessage): string {
  return typeof message === "string" ? message : i18n._(message);
}

/** An error in the app's own words. `getUiMessage()` reads them. */
export class UiError extends Error {
  readonly uiMessage: MessageDescriptor;

  constructor(uiMessage: MessageDescriptor, options?: ErrorOptions) {
    super(i18n._(uiMessage), options); // For the log
    this.uiMessage = uiMessage;
  }
}
