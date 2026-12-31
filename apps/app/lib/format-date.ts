import type { I18n } from "@lingui/core";

/**
 * A date in the user's time zone, such as "Mar 5, 2026". In English, the format is
 * the browser's, so that people outside the US get theirs. In another language, it is
 * that language's, or a translated sentence could have an English date.
 */
export function formatDate(
  i18n: I18n,
  date: string | Date,
  options: Intl.DateTimeFormatOptions = { dateStyle: "medium" },
): string {
  const locale = i18n.locale === "en" ? undefined : i18n.locale;
  return new Date(date).toLocaleString(locale, options);
}
