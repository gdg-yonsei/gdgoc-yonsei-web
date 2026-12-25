import fs from 'node:fs/promises'
import { mkdirSync } from 'node:fs'
import { sessionCookie } from '../helpers/session-cookie'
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

async function writeAuthState(token: string, storageStatePath: string) {
  await fs.writeFile(
    storageStatePath,
    JSON.stringify({ cookies: [sessionCookie(token)], origins: [] }, null, 2)
  )
}

async function writeSeedInfo(seeded: SeededE2EData) {
  await fs.writeFile(SEEDED_DATA_FILE, JSON.stringify(seeded, null, 2))
}

export default async function globalSetup() {
  mkdirSync(AUTH_DIR, { recursive: true })

  const seeded = await migrateAndSeedE2EDatabase()
  await writeSeedInfo(seeded)
  await writeAuthState(getSeededAdminSessionToken(), ADMIN_STORAGE_STATE)
  await writeAuthState(getSeededPasskeySessionToken(), PASSKEY_STORAGE_STATE)
  await writeAuthState(getSeededMemberSessionToken(), MEMBER_STORAGE_STATE)
  await writeAuthState(
    getSeededUnverifiedSessionToken(),
    UNVERIFIED_STORAGE_STATE
  )
}
