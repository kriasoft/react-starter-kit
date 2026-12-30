import type { I18n } from "@lingui/core";

/**
 * A date in the user's time zone, such as "Mar 5, 2026". In English, the browser
 * chooses the format, so that people outside the US get theirs. A translation brings
 * its own, or its sentences would have dates in another language.
 */
export function formatDate(
  i18n: I18n,
  date: string | Date,
  options: Intl.DateTimeFormatOptions = { dateStyle: "medium" },
): string {
  const locale = i18n.locale === "en" ? undefined : i18n.locale;
  return new Date(date).toLocaleString(locale, options);
}
