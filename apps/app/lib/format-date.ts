/** A date in the user's language and time zone, such as "Mar 5, 2026". */
export function formatDate(date: string): string {
  return new Date(date).toLocaleDateString(undefined, { dateStyle: "medium" });
}
