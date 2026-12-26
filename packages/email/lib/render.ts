import type { ReactElement } from "react";
import { render, toPlainText } from "react-email";

/** Returns both versions, so that no email goes out without plain text. */
export async function renderEmail(element: ReactElement) {
  // Not `pretty`: it runs Prettier on every send, and mail clients do not care.
  const html = await render(element);
  return { html, text: toPlainText(html) };
}
