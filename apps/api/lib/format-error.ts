import { DrizzleQueryError } from "drizzle-orm";

/**
 * An error's stack and root cause as text, because Workers logs drop the causes
 * of an error object. Leaves out query parameters, which can hold session
 * tokens and email addresses.
 */
export function formatError(error: Error): string {
  // A set, so that a circular cause ends the loop.
  const chain = new Set<Error>();
  let next: unknown = error;
  while (next instanceof Error && !chain.has(next)) {
    chain.add(next);
    next = next.cause;
  }

  let text = error.stack || String(error); // Better Auth's can be empty
  const root = [...chain].at(-1);
  if (root && root !== error) {
    text += `\nCaused by: ${root}`;
    if ("code" in root && root.code) text += ` (${root.code})`;
  }

  // Drizzle puts them in its message, and tRPC copies the stack that holds it.
  for (const item of chain) {
    if (item instanceof DrizzleQueryError) {
      text = text.replaceAll(`\nparams: ${item.params}`, "");
    }
  }
  return text;
}
