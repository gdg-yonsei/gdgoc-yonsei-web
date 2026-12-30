// 등록과 로그인은 Better Auth 패스키 플러그인이 맡고, 여기서는 이미 로그인한 사람의 확인만 한다. 플러그인의 확인은
// 새 로그인 세션을 만들고 무엇을 확인했는지 묶을 수 없다. rpID, origin과 저장 형식은 플러그인(`auth.ts`)과 같다.
import 'server-only'

import { base64 } from '@better-auth/utils/base64'
import {
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
  type AuthenticationResponseJSON,
  type AuthenticatorTransportFuture,
  type PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/server'
import { and, eq } from 'drizzle-orm'
import { db } from '@/db'
import { passkeys } from '@/db/schema/authenticators'
import { getAuthEnv } from '@/lib/server/env'
import { logger } from '@/lib/server/logger'
import type { LoginSession } from '@/lib/server/second-factor'
import { saveChallenge, takeChallenge } from '@/lib/server/second-factor/store'

function relyingParty() {
  const { origin, hostname } = new URL(getAuthEnv().BETTER_AUTH_URL)
  return { origin, rpID: hostname }
}

function readTransports(transports: string | null) {
  return transports?.split(',') as AuthenticatorTransportFuture[] | undefined
}

/** 브라우저에 넘길 확인 요청. 등록한 패스키가 없으면 `null`이다. */
export async function passkeyOptions(
  session: LoginSession,
  purpose: string
): Promise<PublicKeyCredentialRequestOptionsJSON | null> {
  const registered = await db
    .select({ id: passkeys.credentialID, transports: passkeys.transports })
    .from(passkeys)
    .where(eq(passkeys.userId, session.userId))
  if (registered.length === 0) return null

  const options = await generateAuthenticationOptions({
    rpID: relyingParty().rpID,
    userVerification: 'required',
    allowCredentials: registered.map(({ id, transports }) => ({
      id,
      transports: readTransports(transports),
    })),
  })
  await saveChallenge(session.id, purpose, options.challenge)
  return options
}

/**
 * 브라우저가 보낸 응답이 이 세션·목적의 요청에 본인의 패스키로 답한 것인지 확인한다. 기기가 본인 확인(지문·얼굴·PIN)을
 * 하지 않은 응답은 받지 않는다. 실패해도 challenge는 쓴 것이 되어 새로 시작해야 한다.
 */
export async function verifyPasskey(
  session: LoginSession,
  purpose: string,
  response: unknown
): Promise<boolean> {
  const expectedChallenge = await takeChallenge(session.id, purpose)
  const credentialID = (response as { id?: unknown } | null | undefined)?.id
  if (!expectedChallenge || typeof credentialID !== 'string') return false

  const [passkey] = await db
    .select()
    .from(passkeys)
    .where(
      and(
        eq(passkeys.credentialID, credentialID),
        eq(passkeys.userId, session.userId)
      )
    )
  if (!passkey) return false

  const { origin, rpID } = relyingParty()
  let newCounter: number
  try {
    const { verified, authenticationInfo } = await verifyAuthenticationResponse(
      {
        response: response as AuthenticationResponseJSON,
        expectedChallenge,
        expectedOrigin: origin,
        expectedRPID: rpID,
        credential: {
          id: passkey.credentialID,
          publicKey: base64.decode(passkey.publicKey),
          counter: passkey.counter,
          transports: readTransports(passkey.transports),
        },
        requireUserVerification: true,
      }
    )
    if (!verified) return false
    newCounter = authenticationInfo.newCounter
  } catch (error) {
    // 라이브러리는 서명을 뺀 모든 불일치를 오류로 알린다. 도메인 설정이 틀려도 여기로 오므로 이유를 남긴다.
    logger.warn(
      'second-factor.passkey',
      error instanceof Error ? error.message : 'Verification failed',
      { userId: session.userId }
    )
    return false
  }

  await db
    .update(passkeys)
    .set({ counter: newCounter, userVerifiedAt: new Date() })
    .where(eq(passkeys.id, passkey.id))
  return true
}
