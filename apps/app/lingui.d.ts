import type { MacroMessageDescriptor } from "@lingui/core/macro";
import type { I18nContext } from "@lingui/react";

declare module "@lingui/react/macro" {
  /**
   * Like Lingui's own, but `t` refuses errors. Lingui takes any object with a `message`,
   * so `t(error)` would compile and show the server's text. Use `t(getUiMessage(error))`.
   */
  export function useLingui(): Omit<I18nContext, "_"> & {
    t: {
      (
        descriptor: MacroMessageDescriptor & { stack?: never; status?: never },
      ): string;
      (literals: TemplateStringsArray, ...placeholders: unknown[]): string;
    };
  };
}
