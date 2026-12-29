import { afterEach, describe, expect, it } from 'vitest'
import { getSearchConsoleEnv, getSiteEnv } from '@/lib/server/env-core'

const KEYS = ['GSC_CLIENT_EMAIL', 'GSC_PRIVATE_KEY', 'GSC_SITE_URL'] as const

afterEach(() => {
  for (const key of KEYS) delete process.env[key]
})

describe('getSearchConsoleEnv', () => {
  it('is null unless all three values are set', () => {
    expect(getSearchConsoleEnv()).toBeNull()
    process.env.GSC_CLIENT_EMAIL = 'gyms@project.iam.gserviceaccount.com'
    process.env.GSC_SITE_URL = 'https://gdgoc.yonsei.ac.kr/'
    expect(getSearchConsoleEnv()).toBeNull()
  })

  it('turns escaped newlines in the private key into real ones', () => {
    process.env.GSC_CLIENT_EMAIL = 'gyms@project.iam.gserviceaccount.com'
    process.env.GSC_PRIVATE_KEY =
      '-----BEGIN PRIVATE KEY-----\\nabc\\n-----END PRIVATE KEY-----\\n'
    process.env.GSC_SITE_URL = 'sc-domain:gdgoc.yonsei.ac.kr'
    expect(getSearchConsoleEnv()).toEqual({
      clientEmail: 'gyms@project.iam.gserviceaccount.com',
      privateKey:
        '-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----\n',
      siteUrl: 'sc-domain:gdgoc.yonsei.ac.kr',
    })
  })

  // 배포 화면에서 값을 비워 두면 빈 문자열이 온다. 선택 기능의 빈 값이 다른 기능까지 멈추면 안 된다.
  it('treats empty values as missing without breaking other settings', () => {
    for (const key of KEYS) process.env[key] = ''
    expect(getSearchConsoleEnv()).toBeNull()
    expect(getSiteEnv().NEXT_PUBLIC_SITE_URL).toBeTruthy()
  })
})
