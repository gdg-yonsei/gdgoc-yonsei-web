import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { authJson, timestamp } from '@/db/columns'
import { authSessions } from '@/db/schema/auth-sessions'
import { users } from '@/db/schema/users'

// 필드 이름은 Better Auth getAuthTables() 모델과 같아야 한다. 배열과 json은 JSON 문자열로 저장한다(authJson).
// 사용자 삭제 시 발급 토큰·동의 기록도 함께 지운다.

const id = () =>
  text('id')
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID())

export const jwks = sqliteTable('jwks', {
  id: id(),
  publicKey: text('publicKey').notNull(),
  privateKey: text('privateKey').notNull(),
  createdAt: timestamp('createdAt').notNull(),
  expiresAt: timestamp('expiresAt'),
  alg: text('alg'),
  crv: text('crv'),
})

/** 등록된 MCP 클라이언트(DCR 또는 CIMD로 등록). */
export const oauthClient = sqliteTable(
  'oauth_client',
  {
    id: id(),
    clientId: text('clientId').notNull().unique(),
    clientSecret: text('clientSecret'),
    clientDiscoveryId: text('clientDiscoveryId'),
    disabled: integer('disabled', { mode: 'boolean' }).default(false),
    skipConsent: integer('skipConsent', { mode: 'boolean' }),
    enableEndSession: integer('enableEndSession', { mode: 'boolean' }),
    subjectType: text('subjectType'),
    scopes: authJson('scopes').$type<string[]>(),
    clientCredentialsScopes: authJson('clientCredentialsScopes').$type<
      string[]
    >(),
    userId: text('userId').references(() => users.id, {
      onDelete: 'cascade',
    }),
    createdAt: timestamp('createdAt'),
    updatedAt: timestamp('updatedAt'),
    name: text('name'),
    uri: text('uri'),
    icon: text('icon'),
    contacts: authJson('contacts').$type<string[]>(),
    tos: text('tos'),
    policy: text('policy'),
    softwareId: text('softwareId'),
    softwareVersion: text('softwareVersion'),
    softwareStatement: text('softwareStatement'),
    redirectUris: authJson('redirectUris').$type<string[]>().notNull(),
    postLogoutRedirectUris: authJson('postLogoutRedirectUris').$type<
      string[]
    >(),
    backchannelLogoutUri: text('backchannelLogoutUri'),
    backchannelLogoutSessionRequired: integer(
      'backchannelLogoutSessionRequired',
      { mode: 'boolean' }
    ),
    tokenEndpointAuthMethod: text('tokenEndpointAuthMethod'),
    applicationType: text('applicationType'),
    jwks: text('jwks'),
    jwksUri: text('jwksUri'),
    grantTypes: authJson('grantTypes').$type<string[]>(),
    responseTypes: authJson('responseTypes').$type<string[]>(),
    requirePKCE: integer('requirePKCE', { mode: 'boolean' }),
    dpopBoundAccessTokens: integer('dpopBoundAccessTokens', {
      mode: 'boolean',
    }).default(false),
    referenceId: text('referenceId'),
    metadata: authJson('metadata'),
  },
  (table) => [index('oauth_client_userId_idx').on(table.userId)]
)

/** 토큰을 발급받을 수 있는 보호 리소스(`/api/mcp`). `scripts/prepare-auth.ts`가 빌드 전에 만든다. */
export const oauthResource = sqliteTable('oauth_resource', {
  id: id(),
  identifier: text('identifier').notNull().unique(),
  name: text('name').notNull(),
  accessTokenTtl: integer('accessTokenTtl'),
  refreshTokenTtl: integer('refreshTokenTtl'),
  signingAlgorithm: text('signingAlgorithm'),
  signingKeyId: text('signingKeyId'),
  allowedScopes: authJson('allowedScopes').$type<string[]>(),
  customClaims: authJson('customClaims'),
  dpopBoundAccessTokensRequired: integer('dpopBoundAccessTokensRequired', {
    mode: 'boolean',
  }).default(false),
  disabled: integer('disabled', { mode: 'boolean' }).default(false),
  createdAt: timestamp('createdAt'),
  updatedAt: timestamp('updatedAt'),
  policyVersion: integer('policyVersion'),
  metadata: authJson('metadata'),
})

export const oauthClientResource = sqliteTable(
  'oauth_client_resource',
  {
    id: id(),
    clientId: text('clientId')
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: 'cascade' }),
    resourceId: text('resourceId')
      .notNull()
      .references(() => oauthResource.identifier, { onDelete: 'cascade' }),
    metadata: authJson('metadata'),
    createdAt: timestamp('createdAt'),
  },
  (table) => [
    index('oauth_client_resource_clientId_idx').on(table.clientId),
    index('oauth_client_resource_resourceId_idx').on(table.resourceId),
  ]
)

/** 리프레시 토큰. 회전(rotation) 시 재사용 감지 정보도 함께 저장한다. */
export const oauthRefreshToken = sqliteTable(
  'oauth_refresh_token',
  {
    id: id(),
    token: text('token').notNull().unique(),
    clientId: text('clientId')
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: 'cascade' }),
    sessionId: text('sessionId').references(() => authSessions.id, {
      onDelete: 'set null',
    }),
    userId: text('userId')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    referenceId: text('referenceId'),
    authorizationCodeId: text('authorizationCodeId'),
    resources: authJson('resources').$type<string[]>(),
    requestedUserInfoClaims: authJson('requestedUserInfoClaims').$type<
      string[]
    >(),
    expiresAt: timestamp('expiresAt').notNull(),
    createdAt: timestamp('createdAt').notNull(),
    revoked: timestamp('revoked'),
    rotatedAt: timestamp('rotatedAt'),
    rotationReplayResponse: text('rotationReplayResponse'),
    rotationReplayExpiresAt: timestamp('rotationReplayExpiresAt'),
    authTime: timestamp('authTime'),
    confirmation: authJson('confirmation'),
    scopes: authJson('scopes').$type<string[]>().notNull(),
  },
  (table) => [
    index('oauth_refresh_token_clientId_idx').on(table.clientId),
    index('oauth_refresh_token_sessionId_idx').on(table.sessionId),
    index('oauth_refresh_token_userId_idx').on(table.userId),
    index('oauth_refresh_token_authorizationCodeId_idx').on(
      table.authorizationCodeId
    ),
  ]
)

export const oauthAccessToken = sqliteTable(
  'oauth_access_token',
  {
    id: id(),
    token: text('token').notNull().unique(),
    clientId: text('clientId')
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: 'cascade' }),
    sessionId: text('sessionId').references(() => authSessions.id, {
      onDelete: 'set null',
    }),
    userId: text('userId').references(() => users.id, { onDelete: 'cascade' }),
    referenceId: text('referenceId'),
    authorizationCodeId: text('authorizationCodeId'),
    resources: authJson('resources').$type<string[]>(),
    requestedUserInfoClaims: authJson('requestedUserInfoClaims').$type<
      string[]
    >(),
    refreshId: text('refreshId').references(() => oauthRefreshToken.id, {
      onDelete: 'cascade',
    }),
    expiresAt: timestamp('expiresAt').notNull(),
    createdAt: timestamp('createdAt').notNull(),
    revoked: timestamp('revoked'),
    confirmation: authJson('confirmation'),
    scopes: authJson('scopes').$type<string[]>().notNull(),
  },
  (table) => [
    index('oauth_access_token_clientId_idx').on(table.clientId),
    index('oauth_access_token_sessionId_idx').on(table.sessionId),
    index('oauth_access_token_userId_idx').on(table.userId),
    index('oauth_access_token_authorizationCodeId_idx').on(
      table.authorizationCodeId
    ),
    index('oauth_access_token_refreshId_idx').on(table.refreshId),
  ]
)

/** 사용자가 클라이언트에 허락한 스코프(동의 화면 결과). */
export const oauthConsent = sqliteTable(
  'oauth_consent',
  {
    id: id(),
    clientId: text('clientId')
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: 'cascade' }),
    userId: text('userId').references(() => users.id, { onDelete: 'cascade' }),
    referenceId: text('referenceId'),
    resources: authJson('resources').$type<string[]>(),
    requestedUserInfoClaims: authJson('requestedUserInfoClaims').$type<
      string[]
    >(),
    scopes: authJson('scopes').$type<string[]>().notNull(),
    createdAt: timestamp('createdAt').notNull(),
    updatedAt: timestamp('updatedAt').notNull(),
  },
  (table) => [
    index('oauth_consent_clientId_idx').on(table.clientId),
    index('oauth_consent_userId_idx').on(table.userId),
  ]
)

/** 클라이언트 assertion 재사용 방지 기록. */
export const oauthClientAssertion = sqliteTable('oauth_client_assertion', {
  id: id(),
  expiresAt: timestamp('expiresAt').notNull(),
})
