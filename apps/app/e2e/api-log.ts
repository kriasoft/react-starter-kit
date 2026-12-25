import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { expect } from "@playwright/test";

/** The output of `bun dev`, which `playwright.config.ts` writes here. */
export const apiLogPath = fileURLToPath(
  new URL("../../../.cache/e2e/dev.log", import.meta.url),
);

/**
 * What the API printed for the address: a one-time code after "OTP code for", or
 * a path after "Invitation link for". It does so in development only.
 */
export async function readApiLog(label: string, email: string) {
  const line = new RegExp(`${label} ${email}: (\\S+)`);
  let value = "";
  await expect
    .poll(
      async () => {
        value = line.exec(await readFile(apiLogPath, "utf8"))?.[1] ?? "";
        return value;
      },
      { message: `"${label} ${email}" in ${apiLogPath}` },
    )
    .not.toBe("");
  return value;
}
