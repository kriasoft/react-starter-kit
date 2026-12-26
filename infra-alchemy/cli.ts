/**
 * @file Runs one Alchemy command against one stage.
 *
 * Usage: bun --no-env-file infra-alchemy/cli.ts <staging|production> <command>
 *
 * Alchemy's CLI accepts a `--stage` that overrides the script's, a `--yes` that
 * makes `drift` write, and commands such as `state --backend` that skip the
 * stack's checks and read `.env`. So it gets no flags, and only these commands.
 */

import { isStageName, STAGES } from "./infra";

const COMMANDS = ["plan", "deploy", "drift", "destroy"];

/** Returns the arguments for Bun. Throws if the command must not run. */
export function alchemyArguments(
  [stage, command, ...rest]: string[],
  env: Record<string, string | undefined>,
) {
  if (!isStageName(stage) || !COMMANDS.includes(command) || rest.length > 0) {
    throw new Error(
      `Usage: bun infra-alchemy:<${STAGES.join("|")}> <${COMMANDS.join("|")}>`,
    );
  }
  // Without both, Alchemy uses the login stored in `~/.alchemy`, which may be
  // for another account.
  for (const name of ["CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_API_TOKEN"]) {
    if (!env[name]) throw new Error(`Export ${name} first.`);
  }
  return [
    "--no-env-file",
    // The `alchemy` command would restart Bun without the flag above.
    "node_modules/alchemy/bin/cli.js",
    command,
    "--stage",
    stage,
  ];
}

if (import.meta.main) {
  let args: string[];
  try {
    args = alchemyArguments(Bun.argv.slice(2), process.env);
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }
  const { exitCode } = Bun.spawnSync([process.execPath, ...args], {
    cwd: import.meta.dirname,
    // State holds the database password, so keep it in the gitignored folder.
    env: { ...process.env, ALCHEMY_DIR: ".alchemy" },
    stdio: ["inherit", "inherit", "inherit"],
  });
  process.exit(exitCode);
}
