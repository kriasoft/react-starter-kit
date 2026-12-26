import { readFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

/** All output of `bun dev`, relative to the repository root where it runs. */
export const devLogFile = ".cache/e2e/dev.log";

const devLogPath = fileURLToPath(
  new URL(`../../../${devLogFile}`, import.meta.url),
);

/**
 * The lines the API prints in development. Shared with the server-log filters in
 * the config; CI and the docs repeat this pattern because they cannot import it.
 */
export const codeLinePattern =
  "OTP code for|Invitation link for|Unsubscribe link for";
const codeLine = new RegExp(codeLinePattern);

/** The API prints these in development only, so the tests read them here. */
export function waitForOtpCode(email: string) {
  return waitForLogValue(`OTP code for ${email}: `);
}

export function waitForInvitationPath(email: string) {
  return waitForLogValue(`Invitation link for ${email}: `);
}

export function waitForUnsubscribePath(email: string) {
  return waitForLogValue(`Unsubscribe link for ${email}: `);
}

const LOG_TIMEOUT_MS = 15_000;

/**
 * The latest value after `prefix`, because an address can get several. The value
 * counts only once its line ends, so a partly written line is not read. On
 * timeout the error carries the log without its codes, since an agent cannot
 * see the terminal that `bun dev` would have printed to.
 */
async function waitForLogValue(prefix: string) {
  const deadline = Date.now() + LOG_TIMEOUT_MS;
  for (;;) {
    const log = await readFile(devLogPath, "utf8");
    const [, ...matches] = log.split(prefix);
    const value = matches.at(-1)?.match(/^(\S+)\r?\n/)?.[1];
    if (value) return value;

    if (Date.now() > deadline) {
      const tail = log
        .split("\n")
        .filter((line) => !codeLine.test(line))
        .slice(-40)
        .join("\n");
      throw new Error(
        `"${prefix}" was not printed within ${LOG_TIMEOUT_MS} ms. Log without codes:\n${tail}`,
      );
    }
    await sleep(250);
  }
}
