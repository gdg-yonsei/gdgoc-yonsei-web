// Auth.js 테이블 이름을 유지하므로 Better Auth 모델과 Drizzle 테이블을 schema에서 직접 연결한다.
import 'server-only'

import { betterAuth } from 'better-auth/minimal'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import {
  APIError,
  createAuthMiddleware,
  getSessionFromCtx,
} from 'better-auth/api'
import { passkey } from '@better-auth/passkey'
import { jwt } from 'better-auth/plugins/jwt'
import { mcp } from '@better-auth/mcp'
import { createCimdClientDiscovery } from '@better-auth/cimd'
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
import { getClientAddress, ipAddressOptions } from '@/lib/server/client-address'
import { getAuthEnv } from '@/lib/server/env-core'
import { nextCookies } from '@/lib/server/next-cookies'
import { authRateLimitStorage } from '@/lib/server/rate-limit/auth-storage'
import {
  awaitsSecondFactor,
  deleteSuperAdminPasskey,
  guardConsent,
  guardPasskeyAddition,
  recordPasskeyRegistration,
  recordPasskeySignIn,
} from '@/lib/server/second-factor/auth-hooks'
import { secondFactorPath } from '@/lib/server/second-factor/return-path'
import {
  hasApprovedClient,
  leavesSite,
  ownErrorPage,
  pendingRedirect,
} from '@/lib/mcp/authorize-redirect'
import { separateClientDiscovery } from '@/lib/mcp/client-discovery'
import { fetchClientMetadataResource } from '@/lib/mcp/client-metadata-fetch'
import {
  makeRoomForRegistration,
  registrationsByAddress,
} from '@/lib/mcp/client-registry'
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

type AuthorizeRequest = { method: string; query?: unknown; body?: unknown }

// 인가 요청은 GET이면 쿼리, POST면 본문에 있다. 로그인 뒤 재개는 바깥 요청(패스키 확인 등)이 POST여도 쿼리에 있다.
function authorizationParams(ctx: AuthorizeRequest) {
  const body = ctx.body as { client_id?: unknown } | undefined
  const source = ctx.method === 'POST' && body?.client_id ? 'body' : 'query'
  const params = ctx[source]
  return params && typeof params === 'object'
    ? { source, params: params as Record<string, unknown> }
    : null
}

// redirect 대상이 여럿인 클라이언트는 저장된 동의를 조용히 재사용하지 않고 매번 동의 화면을 거친다.
// 방금 동의 화면에서 승인한 재개(`accept: true`)는 다시 묻지 않는다. 묻으면 동의가 끝나지 않는다.
async function authorizeWithConsentPrompt<T extends AuthorizeRequest>(
  ctx: T
): Promise<T | null> {
  const body = ctx.body as { accept?: unknown } | undefined
  if (ctx.method === 'POST' && body?.accept === true) return null
  const request = authorizationParams(ctx)
  if (!request) return null
  const { source, params } = request
  const clientId = params.client_id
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
      prompt: withConsentPrompt(params.prompt),
    },
  }
}

function createAuth() {
  return betterAuth({
    appName: 'GDGoC Yonsei',
    baseURL: authOrigin,
    secret: authEnv.BETTER_AUTH_SECRET,
    advanced: { ipAddress: ipAddressOptions },
    rateLimit: {
      // 기본값은 실행 중에 process.env.NODE_ENV를 읽는데 Worker에는 그 값이 없어 제한이 꺼진다. 여기에 적은 값은 빌드가 채운다.
      enabled: process.env.NODE_ENV === 'production',
      customStorage: authRateLimitStorage,
    },
    // 앱이 쓰지 않는 쓰기 엔드포인트는 닫는다. 프로필·연결 해제는 자체 서비스가 검증한 뒤 처리하고,
    // OAuth 클라이언트는 /oauth2/register(DCR)와 CIMD로만 만든다. HTTP 요청에만 적용된다.
    disabledPaths: [
      '/update-user',
      '/link-social',
      '/unlink-account',
      '/passkey/update-passkey',
      '/oauth2/create-client',
      '/oauth2/update-client',
      '/oauth2/delete-client',
      '/oauth2/client/rotate-secret',
      '/oauth2/client/rotate-keys',
      '/oauth2/update-consent',
      '/oauth2/delete-consent',
    ],
    database: drizzleAdapter(db, {
      provider: 'sqlite',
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
        if (ctx.path === '/oauth2/consent') {
          return guardConsent(await getSessionFromCtx(ctx))
        }
        if (ctx.path === '/passkey/verify-registration') {
          return guardPasskeyAddition(await getSessionFromCtx(ctx))
        }
        if (ctx.path === '/passkey/delete-passkey') {
          const { id } = (ctx.body ?? {}) as { id?: unknown }
          return deleteSuperAdminPasskey(await getSessionFromCtx(ctx), id)
        }
        if (ctx.path !== '/oauth2/register') return
        const rejection = registrationRejection(ctx.body)
        if (rejection) {
          throw new APIError('BAD_REQUEST', {
            error: rejection.error,
            error_description: rejection.description,
          })
        }
        const address =
          (ctx.headers && getClientAddress(ctx.headers)) ?? 'unknown'
        if (!(await registrationsByAddress.consume(address, 1))) {
          throw new APIError('TOO_MANY_REQUESTS', {
            error: 'temporarily_unavailable',
            error_description:
              'Too many registrations from this address. Try again in an hour.',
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
      // 인가 엔드포인트는 직접 요청뿐 아니라 로그인·동의 뒤 재개에서도 이 경로로 다시 실행된다. 그 결과가 사이트
      // 밖으로 가는 이동이면, 요청한 사람이 그 클라이언트를 승인한 적이 있을 때만 그대로 둔다(authorize-redirect.ts).
      // 동의 화면에서 거절했을 때의 access_denied는 /oauth2/consent가 만들므로 여기를 지나지 않는다.
      after: createAuthMiddleware(async (ctx) => {
        if (ctx.path === '/passkey/verify-authentication') {
          const { response } = (ctx.body ?? {}) as { response?: unknown }
          return recordPasskeySignIn(ctx.context.newSession?.session, response)
        }
        if (ctx.path === '/passkey/verify-registration') {
          if (ctx.context.returned instanceof Error) return
          const { response } = (ctx.body ?? {}) as { response?: unknown }
          return recordPasskeyRegistration(
            await getSessionFromCtx(ctx),
            response
          )
        }
        if (ctx.path !== '/oauth2/authorize') return
        const redirect = pendingRedirect(
          ctx.context.returned,
          ctx.context.responseHeaders
        )
        if (!redirect || !leavesSite(redirect.url, authOrigin)) return

        const params = authorizationParams(ctx)?.params ?? {}
        const clientId = params.client_id
        const session = await getSessionFromCtx(ctx)
        const approved =
          session &&
          typeof clientId === 'string' &&
          (await hasApprovedClient(session.user.id, clientId))
        // 승인한 클라이언트에는 동의 화면 없이 코드가 나간다. 최고관리자는 2차 인증을 마친 뒤 이 요청을 다시 한다.
        const pending = approved && (await awaitsSecondFactor(session))
        if (approved && !pending) return

        const url = pending
          ? secondFactorPath(
              `/api/auth/oauth2/authorize?${new URLSearchParams(
                Object.entries(params).filter(
                  (entry): entry is [string, string] =>
                    typeof entry[1] === 'string'
                )
              )}`
            )
          : ownErrorPage(`${ctx.context.baseURL}/error`, redirect.url)
        if (redirect.json) return ctx.json({ redirect: true, url })
        throw ctx.redirect(url)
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
}

type Auth = ReturnType<typeof createAuth>

let ready: Auth | null = null

/**
 * 준비가 끝난 인스턴스만 isolate에서 함께 쓴다. Better Auth는 만들어질 때 시작한 준비(DB 조회)를 모든 호출이 기다리는데,
 * Workers에서는 그 요청이 먼저 끝나면 준비도 영영 끝나지 않아 그 isolate의 인증이 모두 실패한다. 그래서 모듈에서
 * 만들지 않고, 아직 준비된 것이 없으면 요청마다 자기 것을 만들어 기다린다. 끝나지 않은 약속은 나눠 갖지 않는다.
 */
export async function getAuth(): Promise<Auth> {
  if (ready) return ready
  const auth = createAuth()
  await auth.$context
  return (ready ??= auth)
}

export type AuthSession = Auth['$Infer']['Session']

// 로그인 세션 조회는 같은 요청의 React cache로 합친다.
export const getAuthSession = cache(async (): Promise<AuthSession | null> => {
  const auth = await getAuth()
  return auth.api.getSession({ headers: await headers() })
})
