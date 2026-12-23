/**
 * An error's stack and root cause as text, because Workers logs drop the causes
 * of an error object. Leaves out query parameters.
 */
export function formatError(error: Error): string {
  let root = error;
  const seen = new Set<Error>(); // A cycle would hang the server
  while (root.cause instanceof Error && !seen.has(root)) {
    seen.add(root);
    root = root.cause;
  }

  // Better Auth's errors can have an empty stack.
  let text = omitQueryParams(error.stack || String(error));
  if (root !== error) {
    text += `\nCaused by: ${omitQueryParams(String(root))}`;
    if ("code" in root && root.code) text += ` (${root.code})`;
  }
  return text;
}

/**
 * Removes the parameters Drizzle puts in a failed query's message, which can
 * hold session tokens and email addresses. Works on text, because tRPC and
 * Better Auth's plugins copy that message.
 */
export function omitQueryParams(text: string): string {
  // They end where the stack or the text does.
  return text.replace(/\nparams: [\s\S]*?(?=\n {4}at |$)/g, "");
}
