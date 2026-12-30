/** 2차 인증 테스트가 함께 쓰는 행과 가상 인증기. 부르는 파일이 `@/db`를 테스트 D1로 바꿔 둔다. */
import {
  createHash,
  generateKeyPairSync,
  randomBytes,
  randomUUID,
  sign,
} from 'node:crypto'
import type { AuthenticationResponseJSON } from '@simplewebauthn/server'
import { authSessions } from '@/db/schema/auth-sessions'
import { passkeys } from '@/db/schema/authenticators'
import { storedRole, users, type Role } from '@/db/schema/users'
import { getTestDb } from '@/tests/helpers/d1-test-db'

export async function createUser(role: Role = 'SUPER_ADMIN'): Promise<string> {
  const { db } = await getTestDb()
  const id = randomUUID()
  await db.insert(users).values({
    id,
    name: 'User',
    email: `${id}@example.com`,
    ...storedRole(role),
  })
  return id
}

export async function createSession(userId: string) {
  const { db } = await getTestDb()
  const id = randomUUID()
  await db.insert(authSessions).values({
    id,
    token: randomUUID(),
    userId,
    expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
  })
  return { id, userId }
}

const sha256 = (data: string | Buffer) =>
  createHash('sha256').update(data).digest()

type Assertion = {
  challenge: string
  counter?: number
  userVerified?: boolean
  origin?: string
  rpId?: string
}

/** P-256 키로 실제 응답을 만드는 인증기. 응답은 브라우저가 보내는 JSON과 같은 모양이다. */
export function createAuthenticator() {
  const { publicKey, privateKey } = generateKeyPairSync('ec', {
    namedCurve: 'P-256',
  })
  const { x, y } = publicKey.export({ format: 'jwk' })
  const id = randomBytes(32).toString('base64url')
  // COSE_Key: {1: 2(EC2), 3: -7(ES256), -1: 1(P-256), -2: x, -3: y}
  const cosePublicKey = Buffer.concat([
    Buffer.from('a5010203262001215820', 'hex'),
    Buffer.from(x!, 'base64url'),
    Buffer.from('225820', 'hex'),
    Buffer.from(y!, 'base64url'),
  ])

  return {
    id,
    cosePublicKey,
    respond({
      challenge,
      counter = 0,
      userVerified = true,
      origin = 'http://localhost:3000',
      rpId = 'localhost',
    }: Assertion): AuthenticationResponseJSON {
      const clientData = Buffer.from(
        JSON.stringify({ type: 'webauthn.get', challenge, origin })
      )
      const signCount = Buffer.alloc(4)
      signCount.writeUInt32BE(counter)
      // 플래그: 0x01 사용자 있음(UP), 0x04 본인 확인(UV)
      const flags = Buffer.from([userVerified ? 0x05 : 0x01])
      const authenticatorData = Buffer.concat([sha256(rpId), flags, signCount])
      const signature = sign(
        'sha256',
        Buffer.concat([authenticatorData, sha256(clientData)]),
        privateKey
      )
      return {
        id,
        rawId: id,
        type: 'public-key',
        clientExtensionResults: {},
        response: {
          clientDataJSON: clientData.toString('base64url'),
          authenticatorData: authenticatorData.toString('base64url'),
          signature: signature.toString('base64url'),
        },
      }
    },
  }
}

/** 패스키를 등록해 둔다. 저장 형식은 Better Auth 패스키 플러그인과 같다. */
export async function registerPasskey(userId: string, counter = 0) {
  const { db } = await getTestDb()
  const authenticator = createAuthenticator()
  await db.insert(passkeys).values({
    userId,
    publicKey: authenticator.cosePublicKey.toString('base64'),
    credentialID: authenticator.id,
    counter,
    deviceType: 'multiDevice',
    backedUp: false,
    transports: 'internal,hybrid',
  })
  return authenticator
}
