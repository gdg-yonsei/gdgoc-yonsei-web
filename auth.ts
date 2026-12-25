// Auth.js 테이블 이름을 유지하므로 Better Auth 모델과 Drizzle 테이블을 schema에서 직접 연결한다.
import 'server-only'

import { betterAuth } from 'better-auth/minimal'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { nextCookies } from 'better-auth/next-js'
import { APIError, createAuthMiddleware } from 'better-auth/api'
import { passkey } from '@better-auth/passkey'
import { jwt } from 'better-auth/plugins/jwt'
import { mcp } from '@better-auth/mcp'
import { createCimdClientDiscovery } from '@better-auth/cimd'
import { fetchClientMetadataResource } from '@better-auth/cimd/node'
import { headers } from 'next/headers'
import { cache } from 'react'
import { eq } from 'drizzle-orm'
import { db } from '@/db'
import { verification } from '@/db/schema/verification-tokens'
import { authSessions } from '@/db/schema/auth-sessions'
import { accounts } from '@/db/schema/accounts'
import { users } from '@/db/schema/users'
import { passkeys } from '@/db/schema/authenticators'
import {
  jwks,
  oauthAccessToken,
  oauthClient,
  oauthClientAssertion,
  oauthClientResource,
  oauthConsent,
  oauthRefreshToken,
  oauthResource,
} from '@/db/schema/oauth'
import { ipAddressOptions } from '@/lib/server/client-address'
import { getAuthEnv } from '@/lib/server/env-core'
import { separateClientDiscovery } from '@/lib/mcp/client-discovery'
import { makeRoomForRegistration } from '@/lib/mcp/client-registry'
import {
  registrationRejection,
  withLoopbackApplicationType,
} from '@/lib/mcp/registration'
import {
  hasSeveralRedirectTargets,
  revokeGrantsOnRedirectChange,
  withConsentPrompt,
} from '@/lib/mcp/consent'
import {
  MCP_ACCESS_TOKEN_TTL,
  MCP_ADMIN_ACCESS_TOKEN_TTL,
  MCP_REFRESH_TOKEN_TTL,
  MCP_SCOPES,
  getMcpResourceUrl,
} from '@/lib/mcp/config'

const authEnv = getAuthEnv()
const authOrigin = new URL(authEnv.BETTER_AUTH_URL).origin

// redirect 대상이 여럿인 클라이언트는 저장된 동의를 조용히 재사용하지 않고 매번 동의 화면을 거친다.
// 인가 요청은 GET이면 쿼리, POST면 본문에 있다. 로그인 뒤 재개는 바깥 요청(패스키 확인 등)이 POST여도 쿼리에 있다.
// 방금 동의 화면에서 승인한 재개(`accept: true`)는 다시 묻지 않는다. 묻으면 동의가 끝나지 않는다.
async function authorizeWithConsentPrompt<
  T extends { method: string; query?: unknown; body?: unknown },
>(ctx: T): Promise<T | null> {
  const body = ctx.body as { accept?: unknown; client_id?: unknown } | undefined
  if (ctx.method === 'POST' && body?.accept === true) return null
  const source = ctx.method === 'POST' && body?.client_id ? 'body' : 'query'
  const params = ctx[source]
  if (!params || typeof params !== 'object') return null
  const clientId = (params as Record<string, unknown>).client_id
  if (typeof clientId !== 'string') return null

  const client = await db.query.oauthClient.findFirst({
    where: eq(oauthClient.clientId, clientId),
    columns: { redirectUris: true },
  })
  if (!client || !hasSeveralRedirectTargets(client.redirectUris)) return null
  return {
    ...ctx,
    [source]: {
      ...params,
      prompt: withConsentPrompt((params as Record<string, unknown>).prompt),
    },
  }
}

export const auth = betterAuth({
  appName: 'GDGoC Yonsei',
  baseURL: authOrigin,
  secret: authEnv.BETTER_AUTH_SECRET,
  advanced: { ipAddress: ipAddressOptions },
  // 앱이 쓰지 않는 쓰기 엔드포인트는 닫는다. 프로필·연결 해제는 자체 서비스가 검증한 뒤 처리하고,
  // OAuth 클라이언트는 /oauth2/register(DCR)와 CIMD로만 만든다. HTTP 요청에만 적용된다.
  disabledPaths: [
    '/update-user',
    '/link-social',
    '/unlink-account',
    '/oauth2/create-client',
    '/oauth2/update-client',
    '/oauth2/delete-client',
    '/oauth2/client/rotate-secret',
    '/oauth2/client/rotate-keys',
    '/oauth2/update-consent',
    '/oauth2/delete-consent',
  ],
  database: drizzleAdapter(db, {
    provider: 'pg',
    schema: {
      user: users,
      session: authSessions,
      account: accounts,
      verification,
      passkey: passkeys,
      jwks,
      oauthClient,
      oauthResource,
      oauthClientResource,
      oauthRefreshToken,
      oauthAccessToken,
      oauthConsent,
      oauthClientAssertion,
    },
  }),
  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      if (ctx.path === '/oauth2/authorize') {
        const context = await authorizeWithConsentPrompt(ctx)
        return context ? { context } : undefined
      }
      if (ctx.path !== '/oauth2/register') return
      const rejection = registrationRejection(ctx.body)
      if (rejection) {
        throw new APIError('BAD_REQUEST', {
          error: rejection.error,
          error_description: rejection.description,
        })
      }
      // 승인되지 않은 등록이 상한에 닿았고 지울 만큼 오래된 것도 없으면 받지 않는다.
      if (!(await makeRoomForRegistration())) {
        throw new APIError('SERVICE_UNAVAILABLE', {
          error: 'temporarily_unavailable',
          error_description:
            'Too many clients are waiting for approval. Try again later.',
        })
      }
      const body = withLoopbackApplicationType<unknown>(ctx.body)
      if (body !== ctx.body) {
        return { context: { ...ctx, body } }
      }
    }),
  },
  socialProviders: {
    github: {
      clientId: authEnv.GITHUB_CLIENT_ID,
      clientSecret: authEnv.GITHUB_CLIENT_SECRET,
    },
    google: {
      clientId: authEnv.GOOGLE_CLIENT_ID,
      clientSecret: authEnv.GOOGLE_CLIENT_SECRET,
    },
  },
  plugins: [
    passkey({
      rpID: new URL(authOrigin).hostname,
      rpName: 'GDGoC Yonsei',
      origin: authOrigin,
    }),
    // GYMS MCP 인가 서버. access 토큰은 JWT(JWKS 검증), 역할은 MCP 요청마다
    // DB 에서 다시 읽는다. 등록은 CIMD(MCP 2026-07-28)와 DCR(2025 세대) 둘 다 받는다.
    jwt(),
    mcp({
      resource: getMcpResourceUrl(),
      loginPage: '/auth/sign-in',
      consentPage: '/auth/mcp-consent',
      scopes: ['offline_access', ...MCP_SCOPES],
      clientRegistrationDefaultScopes: ['offline_access', ...MCP_SCOPES],
      clientRegistrationAllowedScopes: ['offline_access', ...MCP_SCOPES],
      allowDynamicClientRegistration: true,
      allowUnauthenticatedClientRegistration: true,
      accessTokenExpiresIn: MCP_ACCESS_TOKEN_TTL,
      refreshTokenExpiresIn: MCP_REFRESH_TOKEN_TTL,
      scopeExpirations: { 'gyms:admin': MCP_ADMIN_ACCESS_TOKEN_TTL },
      // `cimd()` 플러그인이 하는 등록과 같다. 문서 받기 한도를 나누려고 직접 넣는다.
      extensions: [
        {
          clientDiscovery: separateClientDiscovery(() =>
            createCimdClientDiscovery({
              fetchClientMetadataResource,
              metadataProfile: 'mcp-2026-07-28',
              onClientRefreshed: ({ client, previousClient }) =>
                revokeGrantsOnRedirectChange(
                  client.clientId,
                  previousClient.redirectUris ?? [],
                  client.redirectUris ?? []
                ),
            })
          ),
        },
      ],
    }),
    // 반드시 마지막에 둔다. 그래야 Better Auth가 설정한 응답 쿠키가 Route Handler뿐 아니라
    // Next.js Server Action 응답에도 복사된다.
    nextCookies(),
  ],
})

export type AuthSession = typeof auth.$Infer.Session

// 로그인 세션 조회는 같은 요청의 React cache로 합친다.
export const getAuthSession = cache(async (): Promise<AuthSession | null> => {
  return auth.api.getSession({ headers: await headers() })
})
