import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import nextConfig from '@/next.config'

it('serves the build files with the same security headers as every page', async () => {
  const rules = (await nextConfig.headers!()) ?? []
  const everywhere = rules.find(({ source }) => source === '/:path*')!
  const file = readFileSync('public/_headers', 'utf8')
  const [, block] = file.split('/_next/static/*\n')
  expect(block!.trimEnd().split('\n')).toEqual([
    '  Cache-Control: public, max-age=31536000, immutable',
    ...everywhere.headers.map(({ key, value }) => `  ${key}: ${value}`),
  ])
})
