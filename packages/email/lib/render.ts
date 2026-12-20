import type { ReactElement } from "react";
import { render } from "react-email";

export async function renderEmailToHtml(
  element: ReactElement,
): Promise<string> {
  return await render(element, { pretty: true });
}

export async function renderEmailToText(
  element: ReactElement,
): Promise<string> {
  return await render(element, { plainText: true });
}
