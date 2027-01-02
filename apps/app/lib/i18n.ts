/** @file The language of the app. See docs/frontend/i18n.md. */

import { i18n, type MessageDescriptor } from "@lingui/core";

import { messages as en } from "../locales/en.po";

i18n.load({ en });

// Follows every later `i18n.activate()` too
i18n.on("change", () => {
  document.documentElement.lang = i18n.locale;
});
i18n.activate("en");

export { i18n };

/** An error in the app's own words. `getUiMessage()` reads them. */
export class UiError extends Error {
  readonly uiMessage: MessageDescriptor;

  constructor(uiMessage: MessageDescriptor, options?: ErrorOptions) {
    super(i18n.t(uiMessage), options); // For the log
    this.uiMessage = uiMessage;
  }
}
