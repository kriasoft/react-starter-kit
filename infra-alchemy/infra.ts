/**
 * @file Durable Cloudflare resources that the Workers consume: a Hyperdrive
 * configuration and an optional R2 bucket for uploads. It mirrors
 * `infra/modules/cloudflare`; the Workers themselves belong to Wrangler.
 */

import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import * as RemovalPolicy from "alchemy/RemovalPolicy";
import * as Secrets from "alchemy/Secrets";
import { Stage } from "alchemy/Stage";
import { localState, type State } from "alchemy/State";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";

export const STAGES = ["staging", "production"] as const;
export type StageName = (typeof STAGES)[number];

const LOCATIONS = ["wnam", "enam", "weur", "eeur", "apac", "oc"] as const;

/**
 * Keeps these names apart from Terraform's `<slug>-<stage>`. Alchemy silently
 * takes over a Hyperdrive configuration or bucket that has the same name.
 */
const SUFFIX = "alchemy";

export type StageSettings = {
  /**
   * Soft maximum of connections to the database, which Cloudflare may briefly
   * exceed. Not validated, because the limit depends on the Cloudflare plan.
   * @default 20, the Workers Free maximum
   */
  connectionLimit?: number;
  /** Omit for no bucket. Once deployed, removing it fails the plan. */
  uploads?: {
    /** Exact origins allowed to upload, such as `https://example.com`. */
    corsOrigins: readonly string[];
    /** Omit to let Cloudflare choose. It cannot change later. */
    locationHint?: (typeof LOCATIONS)[number];
  };
};

export type Settings = {
  /**
   * Identifies the state, so never
   * change it: a new name starts from an empty state, where nothing is protected.
   */
  stackName: string;
  /** Must match the worker name prefix in `apps/*\/wrangler.jsonc`. */
  projectSlug: string;
  stages: Record<StageName, StageSettings>;
};

export function isStageName(value: string): value is StageName {
  return STAGES.some((stage) => stage === value);
}

// A mistake in the configuration, so a defect: nothing should recover from it.
const invalid = (message: string) => Effect.die(new Error(message));

/** Without `--stage`, Alchemy would fall back to `live_<user>`. */
const stageName = Effect.flatMap(Stage, (stage) =>
  isStageName(stage)
    ? Effect.succeed(stage)
    : invalid(`Unknown stage "${stage}". Use ${STAGES.join(" or ")}.`),
);

/** Returns what to fix, or nothing if the settings are valid. */
function findProblem(slug: string, { uploads }: StageSettings) {
  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(slug)) {
    return 'projectSlug must be lowercase alphanumeric with inner hyphens, e.g. "acme-app".';
  }
  // Checked for the longest name in every stage, so that turning uploads on, or
  // the first production deploy, cannot fail over a slug that worked before.
  const maxLength = 63 - `-production-${SUFFIX}-uploads`.length;
  if (slug.length > maxLength) {
    return `projectSlug must be ${maxLength} characters or fewer, because R2 bucket names cannot exceed 63.`;
  }
  if (!uploads) return;
  if (uploads.corsOrigins.length === 0) {
    return "Set uploads.corsOrigins to your application origin(s), or browsers cannot upload to the bucket.";
  }
  // R2 compares origins as exact strings, so a path or trailing slash would
  // never match. A wildcard would let any site use a presigned URL.
  if (
    !uploads.corsOrigins.every((origin) =>
      /^https?:\/\/[a-z0-9.-]+(:[0-9]+)?$/.test(origin),
    )
  ) {
    return 'List exact origins in uploads.corsOrigins, such as "https://example.com", without a wildcard, path or trailing slash.';
  }
  if (
    uploads.locationHint !== undefined &&
    !LOCATIONS.includes(uploads.locationHint)
  ) {
    return `uploads.locationHint must be one of ${LOCATIONS.join(", ")}.`;
  }
}

function findDatabaseProblem(host: string, password: Redacted.Redacted) {
  if (!/^[a-z0-9.-]+$/.test(host)) {
    return "DATABASE_HOST must be a lowercase hostname only, without a scheme, credentials, port or path.";
  }
  // Hyperdrive is already the pool, and a second one would compete with it for
  // the same connections.
  if (host.includes("-pooler.")) {
    return 'Use Neon\'s unpooled host with Hyperdrive: remove "-pooler" from DATABASE_HOST.';
  }
  // An unset secret in CI arrives as an empty string.
  if (Redacted.value(password) === "") return "DATABASE_PASSWORD is empty.";
}

const database = Config.all({
  host: Config.NonEmptyString("DATABASE_HOST"),
  database: Config.NonEmptyString("DATABASE_NAME"),
  user: Config.NonEmptyString("DATABASE_USER"),
  password: Config.Redacted("DATABASE_PASSWORD"),
});

const resources = ({ projectSlug, stages }: Settings) =>
  Effect.gen(function* () {
    const stage = yield* stageName;
    const settings = stages[stage];
    const origin = yield* database;

    const problem =
      findProblem(projectSlug, settings) ??
      findDatabaseProblem(origin.host, origin.password);
    if (problem) return yield* invalid(problem);

    const name = `${projectSlug}-${stage}-${SUFFIX}`;

    // Deployed Workers are bound to its ID, which a replacement would change.
    // Unlike in Terraform, a new name is a replacement too, so it is refused.
    const hyperdrive = yield* Cloudflare.Hyperdrive.Connection("Database", {
      name,
      origin: { scheme: "postgres", port: 5432, ...origin },
      originConnectionLimit: settings.connectionLimit ?? 20,
      // Cloudflare caches query results unless told not to, and a write does
      // not invalidate them, so session and role checks could read stale rows.
      caching: { disabled: true },
    }).pipe(RemovalPolicy.protect());

    const uploads =
      settings.uploads &&
      (yield* Cloudflare.R2.Bucket("Uploads", {
        name: `${name}-uploads`,
        locationHint: settings.uploads.locationHint,
        // Without a CORS policy, browsers refuse even a correctly signed
        // upload. PUT only, because the API worker serves the files.
        cors: [
          {
            allowedOrigins: [...settings.uploads.corsOrigins],
            allowedMethods: ["PUT"],
            allowedHeaders: ["content-type"],
            maxAgeSeconds: 3600,
          },
        ],
        // R2's own default for a new bucket. Alchemy replaces the whole list,
        // so without it, abandoned multipart uploads would stay forever.
        lifecycleRules: [
          {
            id: "Default Multipart Abort Rule",
            abortMultipartUploadsTransition: {
              condition: { type: "Age", maxAge: 7 * 24 * 60 * 60 },
            },
          },
        ],
      }).pipe(RemovalPolicy.protect()));

    // Copied to wrangler.jsonc by hand, so nothing secret belongs here.
    return {
      hyperdrive_id: hyperdrive.hyperdriveId,
      uploads_bucket_name: uploads?.bucketName ?? null,
    };
  });

/**
 * State is a file on this machine, readable by its owner only, and holds the
 * database password. `Cloudflare.state()` would share it, but deploys a Worker
 * that bundles Alchemy and needs a token that can write every Worker.
 */
export const infra = (
  settings: Settings,
  state: () => Layer.Layer<State, never, Alchemy.StackServices> = localState,
) =>
  Alchemy.Stack(
    settings.stackName,
    {
      providers: Cloudflare.providers(),
      // Exported variables only. By default Alchemy also reads `.env`, which
      // here has a Cloudflare token and account.
      secrets: Secrets.ProcessEnv(),
      // Checks the stage as well, because `destroy` and `drift` open the
      // store without running the program above.
      state: Layer.unwrap(Effect.map(stageName, () => state())),
    },
    resources(settings),
  );
