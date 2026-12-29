/**
 * The address in a sender such as `Acme <hello@acme.dev>`, for the caller to
 * validate. Anything else, a plain address included, returns as is.
 *
 * Not a full RFC 5322 parser: Resend is the final judge. A name with a comma
 * needs double quotes, because a comma separates addresses.
 */
export function getSenderAddress(sender: string) {
  const named =
    /^(?:"(?!\s)[^"<>\p{Cc}\p{Zl}\p{Zp}]+"|(?!\s)[^",<>\p{Cc}\p{Zl}\p{Zp}]+) <([^<>\s]+)>$/u;
  return named.exec(sender)?.[1] ?? sender;
}
