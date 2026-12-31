// @vitest-environment node
/**
 * 큰 DB의 백업을 진짜 workerd에서 확인한다. Worker의 메모리는 128MB인데 로컬 workerd는 이 한도를 막지 않으므로,
 * 한 번에 보내는 양과 올리는 동안 더 읽는지를 잰다. Node의 CompressionStream은 workerd와 달리 읽는 속도에 맞춰 멈춰
 * Node에서 도는 테스트로는 알 수 없다.
 */
import { readFile } from 'node:fs/promises'
import { stripTypeScriptTypes } from 'node:module'
import { gunzipSync } from 'node:zlib'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'
import { afterAll, beforeAll, expect, it } from 'vitest'

const MIB = 1024 * 1024
const ROWS = 48_000

const WORKER = `
import { env, withEnv } from 'cloudflare:workers'
import { backUpDatabase } from './backup.js'

// withEnv 안에서는 env가 아래의 가짜를 가리킨다.
const { DB: database, BACKUPS: bucket } = env
const pages = { read: 0 }
const DB = {
  prepare(sql) {
    if (sql.includes('LIMIT')) {
      pages.read += 1
      if (pages.read === pages.failAt) throw new Error('db down')
    }
    return database.prepare(sql)
  },
  batch: (statements) => database.batch(statements),
}

/** 더 읽는 것이 없을 때까지 업로드를 붙잡아 둔다. */
async function hold() {
  for (let seen = -1; seen !== pages.read; await scheduler.wait(500)) seen = pages.read
}

export default { async fetch(request) {
  Object.assign(pages, { read: 0, failAt: undefined }, await request.json())
  const sent = []
  let aborted = false
  const send = async (bytes) => {
    sent.push({ bytes })
    await hold()
    sent.at(-1).pages = pages.read
  }
  const BACKUPS = {
    async put(key, body) {
      await send(body.byteLength)
      return bucket.put(key, body)
    },
    async createMultipartUpload(key) {
      const upload = await bucket.createMultipartUpload(key)
      return {
        async uploadPart(number, body) {
          await send(body.byteLength)
          return upload.uploadPart(number, body)
        },
        complete: (parts) => upload.complete(parts),
        async abort() {
          await upload.abort()
          aborted = true
        },
      }
    },
  }
  let error = null
  try {
    await withEnv({ DB, BACKUPS }, () => backUpDatabase(new Date('2026-12-30T18:17:00Z')))
  } catch (thrown) {
    error = thrown.message
  }
  return Response.json({ sent, pages: pages.read, error, aborted })
} }`

type Result = {
  sent: { bytes: number; pages: number }[]
  pages: number
  error: string | null
  aborted: boolean
}

let miniflare: Miniflare

beforeAll(async () => {
  const backup = stripTypeScriptTypes(
    await readFile('lib/server/backup.ts', 'utf8')
  )
    .replace("import 'server-only'", '')
    .replace("'@/lib/server/logger'", "'./logger.js'")
  miniflare = new Miniflare(
    convertV4MiniflareOptions({
      compatibilityDate: '2026-12-20',
      compatibilityFlags: ['nodejs_compat'],
      modules: [
        { type: 'ESModule', path: 'main.js', contents: WORKER },
        { type: 'ESModule', path: 'backup.js', contents: backup },
        {
          type: 'ESModule',
          path: 'logger.js',
          contents: 'export const logger = { info() {} }',
        },
      ],
      d1Databases: { DB: 'site' },
      r2Buckets: { BACKUPS: 'backups' },
    })
  )
  // 압축해도 절반 남짓으로만 줄어드는 방문 기록 48MB.
  const database = await miniflare.getD1Database('DB')
  await database.batch([
    database.prepare(
      'create table analytics_events (id integer primary key, label text)'
    ),
    database.prepare(
      `with recursive n(i) as (select 1 union all select i + 1 from n where i < ${ROWS})
       insert into analytics_events select i, hex(randomblob(500)) from n`
    ),
  ])
}, 60_000)

afterAll(() => miniflare.dispose())

async function backUp(options: { failAt?: number } = {}) {
  const response = await miniflare.dispatchFetch('http://worker/', {
    method: 'POST',
    body: JSON.stringify(options),
  })
  return (await response.json()) as Result
}

it('uploads in small parts and reads no further while one is uploading', async () => {
  const { sent, pages, error } = await backUp()

  expect(error).toBeNull()
  expect(Math.max(...sent.map(({ bytes }) => bytes))).toBeLessThanOrEqual(
    8 * MIB
  )
  expect(sent[0]!.pages).toBeLessThan(pages / 2)

  const bucket = await miniflare.getR2Bucket('BACKUPS')
  const file = await bucket.get('2026-12-31.sql.gz')
  const sql = gunzipSync(await file!.arrayBuffer()).toString()
  expect(sql.match(/^INSERT INTO "analytics_events"/gm)).toHaveLength(ROWS)
}, 60_000)

it('keeps the earlier file and drops the parts when reading fails halfway', async () => {
  const bucket = await miniflare.getR2Bucket('BACKUPS')
  await bucket.put('2026-12-31.sql.gz', 'earlier')

  expect(await backUp({ failAt: 8 })).toMatchObject({
    error: 'db down',
    aborted: true,
  })
  expect(await (await bucket.get('2026-12-31.sql.gz'))!.text()).toBe('earlier')
}, 60_000)
