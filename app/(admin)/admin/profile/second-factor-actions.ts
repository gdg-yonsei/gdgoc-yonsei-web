'use server'

import { getAuthSession } from '@/auth'
import {
  confirmTotpSetup,
  disableTotp,
  startTotpSetup,
} from '@/lib/server/services/admin/second-factor-settings'
import {
  fail,
  type Actor,
  type ServiceResult,
} from '@/lib/server/services/admin/types'
import { getWebActor } from '@/lib/server/services/admin/web-actor'

async function withActor<T>(
  run: (actor: Actor) => Promise<ServiceResult<T>>
): Promise<ServiceResult<T>> {
  const actor = await getWebActor()
  return actor ? run(actor) : fail('UNAUTHORIZED', 'Sign in again.')
}

export async function startTotpSetupAction() {
  const session = await getAuthSession()
  return withActor(async (actor) =>
    session
      ? startTotpSetup(actor, {
          email: session.user.email,
          signedInAt: session.session.createdAt,
        })
      : fail('UNAUTHORIZED', 'Sign in again.')
  )
}

export async function confirmTotpSetupAction(code: string) {
  return withActor(async (actor) =>
    typeof code === 'string' && code.length <= 100
      ? confirmTotpSetup(actor, code)
      : fail('VALIDATION', 'The code is not correct.')
  )
}

export async function disableTotpAction() {
  return withActor(disableTotp)
}
