import type { MessageDescriptor } from "@lingui/core";
import type { I18nContext } from "@lingui/react";

/** Written in place. Without a context or a comment, it is just t`…`. */
type MessageLiteral = { message: string } & (
  | { context: string }
  | { comment: string }
);

declare module "@lingui/react/macro" {
  /**
   * Like Lingui's own, except that its `t` takes any object with a `message`, so
   * `t(error)` would compile and show the server's text. Use `t(getUiMessage(error))`.
   */
  export function useLingui(): Omit<I18nContext, "_"> & {
    t: {
      (descriptor: MessageDescriptor | MessageLiteral): string;
      (literals: TemplateStringsArray, ...placeholders: unknown[]): string;
    };
  };
}
