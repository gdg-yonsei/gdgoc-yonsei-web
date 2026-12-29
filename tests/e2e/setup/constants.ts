import path from 'node:path'
import { E2E_PORT } from './worker-env'

export const AUTH_DIR = path.resolve(
  process.cwd(),
  'tests/e2e/.auth',
  E2E_PORT.toString()
)
export const ADMIN_STORAGE_STATE = path.join(
  AUTH_DIR,
  'admin-storage-state.json'
)
export const PASSKEY_STORAGE_STATE = path.join(
  AUTH_DIR,
  'passkey-storage-state.json'
)
export const MEMBER_STORAGE_STATE = path.join(
  AUTH_DIR,
  'member-storage-state.json'
)
export const UNVERIFIED_STORAGE_STATE = path.join(
  AUTH_DIR,
  'unverified-storage-state.json'
)
export const SEEDED_DATA_FILE = path.join(AUTH_DIR, 'seed-data.json')

export type SeededE2EData = {
  generationId: number
  generationName: string
  secondGenerationId: number
  secondGenerationName: string
  partId: number
  secondPartId: number
  projectId: string
  secondProjectId: string
  sessionId: string
  secondSessionId: string
  adminUserId: string
  memberUserId: string
  pendingApproveUserId: string
  pendingDeleteUserId: string
}
