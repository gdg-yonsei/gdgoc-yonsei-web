import fs from 'node:fs/promises'
import { mkdirSync } from 'node:fs'
import { createHmac } from 'node:crypto'
import { URL } from 'node:url'
import {
  ADMIN_STORAGE_STATE,
  AUTH_DIR,
  MEMBER_STORAGE_STATE,
  PASSKEY_STORAGE_STATE,
  SEEDED_DATA_FILE,
  SeededE2EData,
  UNVERIFIED_STORAGE_STATE,
} from './constants'
import {
  getSeededAdminSessionToken,
  getSeededMemberSessionToken,
  getSeededPasskeySessionToken,
  getSeededUnverifiedSessionToken,
  migrateAndSeedE2EDatabase,
} from './seed-db'
import { E2E_AUTH_SECRET, E2E_BASE_URL } from './worker-env'

async function writeAuthState(
  baseURL: string,
  token: string,
  storageStatePath: string
) {
  const signedToken = `${token}.${createHmac('sha256', E2E_AUTH_SECRET)
    .update(token)
    .digest('base64')}`
  const parsedBaseURL = new URL(baseURL)
  const isSecure = parsedBaseURL.protocol === 'https:'
  const domain = parsedBaseURL.hostname

  const cookies = [
    {
      name: `${isSecure ? '__Secure-' : ''}better-auth.session_token`,
      value: signedToken,
      domain,
      path: '/',
      httpOnly: true,
      secure: isSecure,
      sameSite: 'Lax' as const,
      expires: Math.floor(new Date('2099-01-01').getTime() / 1000),
    },
  ]

  await fs.writeFile(
    storageStatePath,
    JSON.stringify({ cookies, origins: [] }, null, 2)
  )
}

async function writeSeedInfo(seeded: SeededE2EData) {
  await fs.writeFile(SEEDED_DATA_FILE, JSON.stringify(seeded, null, 2))
}

export default async function globalSetup() {
  mkdirSync(AUTH_DIR, { recursive: true })

  const seeded = await migrateAndSeedE2EDatabase()
  await writeSeedInfo(seeded)
  await writeAuthState(
    E2E_BASE_URL,
    getSeededAdminSessionToken(),
    ADMIN_STORAGE_STATE
  )
  await writeAuthState(
    E2E_BASE_URL,
    getSeededPasskeySessionToken(),
    PASSKEY_STORAGE_STATE
  )
  await writeAuthState(
    E2E_BASE_URL,
    getSeededMemberSessionToken(),
    MEMBER_STORAGE_STATE
  )
  await writeAuthState(
    E2E_BASE_URL,
    getSeededUnverifiedSessionToken(),
    UNVERIFIED_STORAGE_STATE
  )
}
