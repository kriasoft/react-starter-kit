import { z } from "zod";

/** Environment contract and source for the inferred `Env` type. */
export const envSchema = z.object({
  // No DATABASE_URL: the Worker reaches Postgres through a Hyperdrive binding,
  // which `dev.ts` derives from that variable locally.
  ENVIRONMENT: z.enum(["production", "staging", "development"]),
  // Required: the SPA build fails without it and every Wrangler env sets it.
  APP_NAME: z.string(),
  APP_ORIGIN: z.url(),
  BETTER_AUTH_SECRET: z.string().min(32),
  // Email OTP is the primary sign-in method, so mail delivery is not optional.
  RESEND_API_KEY: z.string(),
  RESEND_EMAIL_FROM: z.email(),
  // Google OAuth (optional – both or neither; see `googleProvider` in auth.ts).
  // Without them sign-in still works through email OTP and passkeys.
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  // Stripe billing (optional – app works without these, billing features disabled)
  STRIPE_SECRET_KEY: z.string().startsWith("sk_").optional(),
  STRIPE_WEBHOOK_SECRET: z.string().startsWith("whsec_").optional(),
  STRIPE_STARTER_PRICE_ID: z.string().startsWith("price_").optional(),
  STRIPE_PRO_PRICE_ID: z.string().startsWith("price_").optional(),
  STRIPE_PRO_ANNUAL_PRICE_ID: z.string().startsWith("price_").optional(),
});

/**
 * The Bun server's contract (`server.ts`), parsed once at startup. Workers
 * bindings arrive on `c.env` per request and are not parsed, and `dev.ts`
 * combines Wrangler bindings with `process.env`.
 */
export const serverEnvSchema = envSchema.extend({
  // Not development: it prints OTP codes to the log and disables rate limiting.
  ENVIRONMENT: z.enum(["production", "staging"]),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  PORT: z.coerce.number().int().min(1).max(65535).default(8080),
  // Per process. Postgres caps connections across every replica.
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).default(5),
});

/**
 * Type-safe environment variables interface.
 * Inferred from the Zod schema to ensure type safety.
 */
export type Env = z.infer<typeof envSchema>;
