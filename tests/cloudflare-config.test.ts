// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import cloudflareConfig from '@/cloudflare.config'
import { EMAIL_SENDER, applyTargetEnv } from '@/lib/deployment-targets'

type Binding = { type: string; value?: string; name?: string; id?: string }
type WorkerConfig = {
  name: string
  domains?: string[]
  workersDev: boolean
  triggers: { type: string; pattern?: string }[]
  env: Record<string, Binding>
}

async function configFor(mode: string): Promise<WorkerConfig> {
  const load = cloudflareConfig as unknown as (context: {
    mode: string
    isPreview: boolean
  }) => Promise<{ worker: WorkerConfig }>
  return (await load({ mode, isPreview: false })).worker
}

const text = ({ env }: WorkerConfig) =>
  Object.fromEntries(
    Object.entries(env).flatMap(([name, { type, value }]) =>
      type === 'text' ? [[name, value]] : []
    )
  )
const secrets = ({ env }: WorkerConfig) =>
  Object.keys(env).filter((name) => env[name]!.type === 'secret')

beforeEach(() => {
  vi.stubEnv('CLOUDFLARE_ACCOUNT_ID', '0123456789abcdef0123456789abcdef')
  // 개발자의 셸이나 .env에 있는 값이 배포에 섞이면 안 된다.
  vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'http://localhost:3000')
  vi.stubEnv('NEXT_PUBLIC_IMAGE_URL', 'https://elsewhere.example')
  vi.stubEnv('BETTER_AUTH_URL', 'http://localhost:3000')
  vi.stubEnv('R2_BUCKET_NAME', 'elsewhere')
})
afterEach(() => vi.unstubAllEnvs())

describe('production', () => {
  it('serves the two hosts with production resources only', async () => {
    const config = await configFor('production')
    expect(config.name).toBe('gdgoc-yonsei-web')
    expect(config.triggers.flatMap(({ pattern }) => pattern ?? [])).toEqual([
      'gdgoc.moveto.kr/*',
      'gdgoc.yonsei.ac.kr/*',
    ])
    expect(config.domains).toBeUndefined()
    expect(config.env.DB).toMatchObject({ name: 'gdgoc-yonsei-db' })
    expect(config.env.DB!.id).toMatch(/^(?!0{8})[0-9a-f-]{36}$/)
    expect(text(config)).toMatchObject({
      NODE_ENV: 'production',
      BETTER_AUTH_URL: 'https://gdgoc.yonsei.ac.kr',
      NEXT_PUBLIC_SITE_URL: 'https://gdgoc.yonsei.ac.kr',
      NEXT_PUBLIC_IMAGE_URL: 'https://image.gdgyonsei.moveto.kr',
      R2_BUCKET_NAME: 'gdgoc-yonsei',
      ALIAS_REDIRECT: 'on',
    })
    expect(config.env.BACKUPS).toMatchObject({ name: 'gdgoc-yonsei-db-backup' })
    expect(config.env.EMAIL).toEqual({
      type: 'send-email',
      allowedSenderAddresses: [EMAIL_SENDER.email],
    })
    expect(JSON.stringify(config)).not.toMatch(/preview|dev\.image|-dev"/)
  })
})

describe('preview', () => {
  it('shares nothing with production', async () => {
    const preview = await configFor('preview')
    const production = await configFor('production')
    expect(preview.name).toBe('gdgoc-yonsei-web-preview')
    expect(preview.domains).toEqual(['gdgoc-preview.moveto.kr'])
    expect(preview.workersDev).toBe(false)
    expect(preview.triggers.map(({ type }) => type)).toEqual(['scheduled'])
    expect(text(preview)).toMatchObject({
      NODE_ENV: 'production',
      BETTER_AUTH_URL: 'https://gdgoc-preview.moveto.kr',
      NEXT_PUBLIC_SITE_URL: 'https://gdgoc-preview.moveto.kr',
      NEXT_PUBLIC_IMAGE_URL: 'https://dev.image.gdgyonsei.moveto.kr',
      R2_BUCKET_NAME: 'gdgoc-yonsei-dev',
    })
    for (const [name, binding] of Object.entries(production.env)) {
      const other = preview.env[name]
      if (binding.type === 'd1' || binding.type === 'r2') {
        expect(other!.name, name).not.toBe(binding.name)
      }
    }
    expect(preview.env.DB!.id).not.toBe(production.env.DB!.id)
  })

  it('cannot send mail or read Search Console', async () => {
    const preview = await configFor('preview')
    expect(preview.env).not.toHaveProperty('EMAIL')
    expect(secrets(preview)).toEqual([
      'BETTER_AUTH_SECRET',
      'GITHUB_CLIENT_ID',
      'GITHUB_CLIENT_SECRET',
      'GOOGLE_CLIENT_ID',
      'GOOGLE_CLIENT_SECRET',
      'R2_ACCESS_KEY',
      'R2_SECRET_KEY',
    ])
  })
})

describe.each(['production', 'preview'])('a %s build', (mode) => {
  it('compiles in the same addresses that the Worker is deployed with', async () => {
    const env = { NEXT_PUBLIC_SITE_URL: 'http://localhost:3000' }
    applyTargetEnv(mode, env as unknown as NodeJS.ProcessEnv)
    expect(text(await configFor(mode))).toMatchObject(env)
  })

  it.each(['', 'test-account'])('fails with the account ID %j', async (id) => {
    vi.stubEnv('CLOUDFLARE_ACCOUNT_ID', id)
    await expect(configFor(mode)).rejects.toThrow('CLOUDFLARE_ACCOUNT_ID')
  })
})

it('gives a local build no name, address or schedule of a deployment', async () => {
  const config = await configFor('e2e')
  expect(config.name).toBe('gdgoc-yonsei-web-local')
  expect(config.triggers).toEqual([])
  expect(config.domains).toBeUndefined()
  expect(text(config).NEXT_PUBLIC_SITE_URL).toBe('http://localhost:3000')
})
