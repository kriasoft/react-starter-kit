import { getSenderAddress } from "@repo/shared";
import { z } from "zod";

/** Environment contract and source for the inferred `Env` type. */
export const envSchema = z.object({
  // No DATABASE_URL: the Worker reaches Postgres through a Hyperdrive binding,
  // which `dev.ts` derives from that variable locally.
  ENVIRONMENT: z.enum(["production", "staging", "development"]),
  // Required: the SPA build fails without it and every Wrangler env sets it.
  APP_NAME: z.string(),
  // An origin, not a URL: auth appends `/api/auth`, so a trailing slash 404s.
  APP_ORIGIN: z
    .url({ protocol: /^https?$/, abort: true })
    .refine((url) => URL.parse(url)?.origin === url, {
      error: "Expected an origin such as https://example.com, with no path",
    }),
  BETTER_AUTH_SECRET: z.string().min(32),
  // Optional for local sign-in, which prints its codes. Wrangler and
  // `serverEnvSchema` require it in staging and production.
  RESEND_API_KEY: z.string().min(1).optional(),
  // No `RESEND_` prefix: the sender is the app's, only the key is the provider's.
  EMAIL_FROM: z
    .string()
    .refine((from) => z.email().safeParse(getSenderAddress(from)).success, {
      error: "Expected hello@acme.dev or Acme <hello@acme.dev>",
    }),
  // Google OAuth (optional – both or neither; see `googleProvider` in auth.ts).
  // Without them sign-in still works through email OTP and passkeys.
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  // Stripe billing (optional – app works without these, billing features disabled)
  STRIPE_SECRET_KEY: z.string().startsWith("sk_").optional(),
  STRIPE_WEBHOOK_SECRET: z.string().startsWith("whsec_").optional(),
  STRIPE_STARTER_PRICE_ID: z.string().startsWith("price_").optional(),
  STRIPE_PRO_MONTHLY_PRICE_ID: z.string().startsWith("price_").optional(),
  STRIPE_PRO_ANNUAL_PRICE_ID: z.string().startsWith("price_").optional(),
  // Lets AI assistants connect through MCP (optional – off without it, see mcp/)
  MCP_ENABLED: z.enum(["true", "false"]).optional(),
});

/** Parsed once by the Bun server (`server.ts`). Workers bindings are not parsed. */
export const serverEnvSchema = envSchema.extend({
  // Not development: it prints OTP codes to the log and disables rate limiting.
  ENVIRONMENT: z.enum(["production", "staging"]),
  RESEND_API_KEY: z.string().min(1),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/, abort: true }).refine(
    (value) => {
      const url = URL.parse(value);
      if (!url) return false;
      // Check the host pg connects to: a nonempty `host` parameter overrides the
      // authority, as in postgres://user:pw@localhost/db?host=/cloudsql/x. pg
      // reads a repeated one differently from this check.
      const params = url.searchParams.getAll("host");
      if (params.length > 1) return false;
      const host = params[0] || url.hostname;
      return !!host && url.pathname.startsWith("/") && url.pathname.length > 1;
    },
    { error: "Expected a PostgreSQL URL with a host and a database name" },
  ),
  PORT: z.coerce.number().int().min(1).max(65535).default(8080),
  // Per process. Postgres caps connections across every replica.
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).default(5),
});

export type Env = z.infer<typeof envSchema>;
