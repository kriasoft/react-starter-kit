// OAuth 2.1 authorization server for the MCP endpoint: signing keys, registered
// clients, and what users have granted them. Written only while MCP is enabled.
// @see https://www.better-auth.com/docs/plugins/mcp

import {
  boolean,
  foreignKey,
  index,
  integer,
  jsonb,
  snakeCase,
  text,
  timestamp,
  unique,
} from "drizzle-orm/pg-core";

import { newAuthId } from "./id";
import { member } from "./organization";
import { session, user } from "./user";

const createdAt = () =>
  timestamp({ withTimezone: true, mode: "date" }).defaultNow().notNull();
const updatedAt = () =>
  timestamp({ withTimezone: true, mode: "date" })
    .defaultNow()
    .$onUpdate(() => new Date())
    .notNull();

/** Keys that sign access tokens. Private keys are encrypted with `BETTER_AUTH_SECRET`. */
export const jwks = snakeCase.table("jwks", {
  id: text()
    .primaryKey()
    .$defaultFn(() => newAuthId("jwks")),
  publicKey: text().notNull(),
  privateKey: text().notNull(),
  alg: text(),
  crv: text(),
  expiresAt: timestamp({ withTimezone: true, mode: "date" }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** An application that can ask users for access. */
export const oauthClient = snakeCase.table(
  "oauth_client",
  {
    id: text()
      .primaryKey()
      .$defaultFn(() => newAuthId("oauthClient")),
    clientId: text().notNull().unique("oauth_client_client_id_unique"),
    clientSecret: text(),
    clientDiscoveryId: text(),
    disabled: boolean().default(false).notNull(),
    skipConsent: boolean(),
    enableEndSession: boolean(),
    subjectType: text(),
    scopes: text().array(),
    clientCredentialsScopes: text().array().default([]),
    userId: text().references(() => user.id, { onDelete: "cascade" }),
    name: text(),
    uri: text(),
    icon: text(),
    contacts: text().array(),
    tos: text(),
    policy: text(),
    softwareId: text(),
    softwareVersion: text(),
    softwareStatement: text(),
    redirectUris: text().array().notNull(),
    postLogoutRedirectUris: text().array(),
    backchannelLogoutUri: text(),
    backchannelLogoutSessionRequired: boolean(),
    tokenEndpointAuthMethod: text(),
    applicationType: text(),
    jwks: text(),
    jwksUri: text(),
    grantTypes: text().array(),
    responseTypes: text().array(),
    requirePKCE: boolean("require_pkce"),
    dpopBoundAccessTokens: boolean().default(false),
    referenceId: text(),
    metadata: jsonb(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [index("oauth_client_user_id_idx").on(table.userId)],
);

/** A server that access tokens are issued for. The MCP endpoint is the only one. */
export const oauthResource = snakeCase.table("oauth_resource", {
  id: text()
    .primaryKey()
    .$defaultFn(() => newAuthId("oauthResource")),
  identifier: text().notNull().unique("oauth_resource_identifier_unique"),
  name: text().notNull(),
  accessTokenTtl: integer(),
  refreshTokenTtl: integer(),
  signingAlgorithm: text(),
  signingKeyId: text(),
  allowedScopes: text().array(),
  customClaims: jsonb(),
  dpopBoundAccessTokensRequired: boolean().default(false),
  disabled: boolean().default(false),
  policyVersion: integer().default(1),
  metadata: jsonb(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** Which clients may ask for tokens for which resource. */
export const oauthClientResource = snakeCase.table(
  "oauth_client_resource",
  {
    id: text()
      .primaryKey()
      .$defaultFn(() => newAuthId("oauthClientResource")),
    clientId: text()
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: "cascade" }),
    resourceId: text().notNull(),
    metadata: jsonb(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    // Named, because the default is too long for PostgreSQL and becomes a hash
    foreignKey({
      name: "oauth_client_resource_resource_id_fkey",
      columns: [table.resourceId],
      foreignColumns: [oauthResource.identifier],
    }).onDelete("cascade"),
    unique("oauth_client_resource_client_id_resource_id_unique").on(
      table.clientId,
      table.resourceId,
    ),
    index("oauth_client_resource_client_id_idx").on(table.clientId),
    index("oauth_client_resource_resource_id_idx").on(table.resourceId),
  ],
);

/**
 * What a user allows a client to do in one organization.
 *
 * `referenceId` is the user's membership, not the organization. The foreign key,
 * which Better Auth does not have, deletes the consent with the membership, so a
 * user who is removed and joins again has to approve the client again.
 */
export const oauthConsent = snakeCase.table(
  "oauth_consent",
  {
    id: text()
      .primaryKey()
      .$defaultFn(() => newAuthId("oauthConsent")),
    clientId: text()
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: "cascade" }),
    userId: text().references(() => user.id, { onDelete: "cascade" }),
    referenceId: text().references(() => member.id, { onDelete: "cascade" }),
    resources: text().array(),
    requestedUserInfoClaims: text().array(),
    scopes: text().array().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    // Better Auth looks for a consent before it adds one, so two approvals at the same
    // time could add two, and disconnecting would end only one of them.
    unique("oauth_consent_client_id_user_id_reference_id_unique").on(
      table.clientId,
      table.userId,
      table.referenceId,
    ),
    index("oauth_consent_client_id_idx").on(table.clientId),
    index("oauth_consent_user_id_idx").on(table.userId),
    index("oauth_consent_reference_id_idx").on(table.referenceId),
  ],
);

/** Tokens are stored hashed. `referenceId` is the same as in `oauthConsent`. */
export const oauthRefreshToken = snakeCase.table(
  "oauth_refresh_token",
  {
    id: text()
      .primaryKey()
      .$defaultFn(() => newAuthId("oauthRefreshToken")),
    token: text().notNull().unique("oauth_refresh_token_token_unique"),
    clientId: text()
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: "cascade" }),
    // Not a cascade: with `offline_access`, a client keeps access after sign-out
    sessionId: text().references(() => session.id, { onDelete: "set null" }),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    referenceId: text().references(() => member.id, { onDelete: "cascade" }),
    authorizationCodeId: text(),
    resources: text().array(),
    requestedUserInfoClaims: text().array(),
    scopes: text().array().notNull(),
    revoked: timestamp({ withTimezone: true, mode: "date" }),
    rotatedAt: timestamp({ withTimezone: true, mode: "date" }),
    rotationReplayResponse: text(),
    rotationReplayExpiresAt: timestamp({ withTimezone: true, mode: "date" }),
    authTime: timestamp({ withTimezone: true, mode: "date" }),
    confirmation: jsonb(),
    expiresAt: timestamp({ withTimezone: true, mode: "date" }).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("oauth_refresh_token_client_id_idx").on(table.clientId),
    index("oauth_refresh_token_session_id_idx").on(table.sessionId),
    index("oauth_refresh_token_user_id_idx").on(table.userId),
    index("oauth_refresh_token_reference_id_idx").on(table.referenceId),
    index("oauth_refresh_token_authorization_code_id_idx").on(
      table.authorizationCodeId,
    ),
    index("oauth_refresh_token_expires_at_idx").on(table.expiresAt),
  ],
);

/** Opaque access tokens. Those for the MCP endpoint are JWTs, which are not stored. */
export const oauthAccessToken = snakeCase.table(
  "oauth_access_token",
  {
    id: text()
      .primaryKey()
      .$defaultFn(() => newAuthId("oauthAccessToken")),
    token: text().notNull().unique("oauth_access_token_token_unique"),
    clientId: text()
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: "cascade" }),
    sessionId: text().references(() => session.id, { onDelete: "set null" }),
    userId: text().references(() => user.id, { onDelete: "cascade" }),
    referenceId: text().references(() => member.id, { onDelete: "cascade" }),
    authorizationCodeId: text(),
    resources: text().array(),
    requestedUserInfoClaims: text().array(),
    refreshId: text().references(() => oauthRefreshToken.id, {
      onDelete: "cascade",
    }),
    scopes: text().array().notNull(),
    revoked: timestamp({ withTimezone: true, mode: "date" }),
    confirmation: jsonb(),
    expiresAt: timestamp({ withTimezone: true, mode: "date" }).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("oauth_access_token_client_id_idx").on(table.clientId),
    index("oauth_access_token_session_id_idx").on(table.sessionId),
    index("oauth_access_token_user_id_idx").on(table.userId),
    index("oauth_access_token_reference_id_idx").on(table.referenceId),
    index("oauth_access_token_authorization_code_id_idx").on(
      table.authorizationCodeId,
    ),
    index("oauth_access_token_refresh_id_idx").on(table.refreshId),
  ],
);

/** Used client assertions. Only `private_key_jwt` clients, which MCP does not use, add rows. */
export const oauthClientAssertion = snakeCase.table("oauth_client_assertion", {
  id: text()
    .primaryKey()
    .$defaultFn(() => newAuthId("oauthClientAssertion")),
  expiresAt: timestamp({ withTimezone: true, mode: "date" }).notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});
