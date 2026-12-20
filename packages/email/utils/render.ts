import type { ReactElement } from "react";
import { render } from "react-email";

/**
 * Render a React email element to HTML string
 * @param element React email element
 * @returns HTML string
 */
export async function renderEmailToHtml(
  element: ReactElement,
): Promise<string> {
  return await render(element, { pretty: true });
}

/**
 * Render a React email element to plain text string
 * @param element React email element
 * @returns Plain text string
 */
export async function renderEmailToText(
  element: ReactElement,
): Promise<string> {
  return await render(element, { plainText: true });
}
