/**
 * An error's stack and root cause as text, because Workers logs drop the causes
 * of an error object. Leaves out SQL parameters.
 */
export function formatError(error: Error): string {
  let root = error;
  const seen = new Set<Error>(); // A cycle would hang the server
  while (root.cause instanceof Error && !seen.has(root)) {
    seen.add(root);
    root = root.cause;
  }

  // Redacting the message first keeps the stack frames that follow it. The
  // stack can hold another error's message, so redact the result too.
  const stack = error.stack || String(error); // Better Auth's can be empty
  let text = redactSqlParams(
    stack.replace(error.message, () => redactSqlParams(error.message)),
  );
  if (root !== error) {
    text += `\nCaused by: ${redactSqlParams(String(root))}`;
    if ("code" in root && root.code) text += ` (${root.code})`;
  }
  return text;
}

/**
 * Redacts the parameters Drizzle puts in a failed query's message, which can
 * hold session tokens and email addresses. Works on text, because tRPC and
 * Better Auth's plugins copy that message. Removes everything after them too:
 * a parameter can contain any text, so nothing marks where they end.
 */
export function redactSqlParams(text: string): string {
  // `formatError` redacts twice, so the marker must not match the pattern.
  return text.replace(/\nparams: [\s\S]*/, "\n[SQL parameters redacted]");
}
