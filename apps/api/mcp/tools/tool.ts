/** @file What the tools have in common. */

import type { CallToolResult } from "@modelcontextprotocol/server";
import type { Database } from "@repo/db";

import type { McpGrant } from "../grants";

/** What a tool may use. It acts within the grant, never on what the model names. */
export interface ToolContext {
  db: Database;
  grant: McpGrant;
  enforcePlanLimits: boolean;
  onError: (error: Error) => void;
}

/**
 * Wrap every tool in it. The SDK sends the message of whatever a tool throws to the
 * model, and that of a failed query holds SQL. Expected failures are results instead.
 */
export const hideErrors =
  <Input>(
    { onError }: ToolContext,
    run: (input: Input) => Promise<CallToolResult>,
  ) =>
  async (input: Input): Promise<CallToolResult> => {
    try {
      return await run(input);
    } catch (error) {
      onError(error instanceof Error ? error : new Error(String(error)));
      return {
        isError: true,
        content: [
          { type: "text", text: "Something went wrong. Try again later." },
        ],
      };
    }
  };
