'use server'

import type { PublicKeyCredentialRequestOptionsJSON } from '@simplewebauthn/server'
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { getAuth, getAuthSession } from '@/auth'
import { readUserRole } from '@/lib/server/fetcher/admin/read-user-role'
import {
  recordSecondFactor,
  type LoginSession,
} from '@/lib/server/second-factor'
import {
  passkeyOptions,
  verifyPasskey,
} from '@/lib/server/second-factor/passkey'
import { verifyCode } from '@/lib/server/second-factor/totp'

export type CheckResult =
  'ok' | 'wrong' | 'used' | 'locked' | 'noPasskey' | 'failed'

// 가장 긴 목적도 이메일과 id 정도다. 길이를 정해 두어 해시할 값이 끝없이 길어지지 않게 한다.
const MAX_PURPOSE_LENGTH = 1000
const MAX_CODE_LENGTH = 100

/** 확인을 받을 로그인 세션. 최고관리자만 쓰며, 확인하기 전에 부르므로 역할은 저장된 값으로 본다. */
async function sessionToVerify(purpose: unknown): Promise<LoginSession | null> {
  if (typeof purpose !== 'string' || purpose.length > MAX_PURPOSE_LENGTH) {
    return null
  }
  const session = await getAuthSession()
  if (!session || (await readUserRole(session.user.id)) !== 'SUPER_ADMIN') {
    return null
  }
  return { id: session.session.id, userId: session.user.id }
}

export async function startPasskeyCheck(
  purpose: string
): Promise<PublicKeyCredentialRequestOptionsJSON | 'noPasskey' | 'failed'> {
  const session = await sessionToVerify(purpose)
  if (!session) return 'failed'
  return (await passkeyOptions(session, purpose)) ?? 'noPasskey'
}

export async function finishPasskeyCheck(
  purpose: string,
  response: unknown
): Promise<CheckResult> {
  const session = await sessionToVerify(purpose)
  if (!session || !(await verifyPasskey(session, purpose, response))) {
    return 'failed'
  }
  await recordSecondFactor(session, purpose)
  return 'ok'
}

export async function submitCode(
  purpose: string,
  code: string
): Promise<CheckResult> {
  const session = await sessionToVerify(purpose)
  if (!session) return 'failed'
  if (typeof code !== 'string' || code.length > MAX_CODE_LENGTH) return 'wrong'
  const result = await verifyCode(session.userId, code)
  if (result === 'ok') await recordSecondFactor(session, purpose)
  return result
}

/** 확인할 수 없는 계정으로 들어온 사람이 다른 계정으로 다시 로그인하게 한다. */
export async function signInWithAnotherAccountAction(): Promise<void> {
  const auth = await getAuth()
  await auth.api.signOut({ headers: await headers() })
  redirect('/auth/sign-in')
}
