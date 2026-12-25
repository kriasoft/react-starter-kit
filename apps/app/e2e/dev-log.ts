import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { expect } from "@playwright/test";

/** All output of `bun dev`, relative to the repository root where it runs. */
export const devLogFile = ".cache/e2e/dev.log";

const devLogPath = fileURLToPath(
  new URL(`../../../${devLogFile}`, import.meta.url),
);

/** The API prints these in development only, so the tests read them here. */
export function waitForOtpCode(email: string) {
  return waitForLogValue(`OTP code for ${email}: `);
}

export function waitForInvitationPath(email: string) {
  return waitForLogValue(`Invitation link for ${email}: `);
}

/**
 * The latest value after `prefix`, because a resend prints a new one. The value
 * counts only once its line ends, so a partly written line is not read.
 */
async function waitForLogValue(prefix: string) {
  let value = "";
  await expect
    .poll(
      async () => {
        const [, ...matches] = (await readFile(devLogPath, "utf8")).split(
          prefix,
        );
        value = matches.at(-1)?.match(/^(\S+)\r?\n/)?.[1] ?? "";
        return value;
      },
      { message: `"${prefix}" in ${devLogPath}` },
    )
    .not.toBe("");
  return value;
}
