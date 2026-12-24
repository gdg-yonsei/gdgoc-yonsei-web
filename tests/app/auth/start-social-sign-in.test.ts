import { beforeEach, describe, expect, it, vi } from 'vitest'

const { signInSocial, requestHeaders, options } = vi.hoisted(() => {
  const options: { advanced?: { ipAddress: { disableIpTracking: boolean } } } =
    {}
  return {
    signInSocial: vi.fn(),
    requestHeaders: { value: new Headers() },
    options,
  }
})

vi.mock('@/auth', () => ({
  auth: { api: { signInSocial }, options },
}))
vi.mock('next/headers', () => ({
  headers: () => Promise.resolve(requestHeaders.value),
}))
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`redirect:${url}`)
  },
}))

import { startSocialSignIn } from '@/app/(admin)/auth/sign-in/sign-in-options/start-social-sign-in'

function from(ip: string) {
  requestHeaders.value = new Headers({ 'x-forwarded-for': ip })
}

describe('startSocialSignIn', () => {
  beforeEach(() => {
    signInSocial.mockReset()
    signInSocial.mockResolvedValue({ url: 'https://github.com/login/oauth' })
    delete options.advanced
  })

  it('starts the provider login and redirects to it', async () => {
    from('203.0.113.1')
    await expect(startSocialSignIn('github', '/admin')).rejects.toThrow(
      'redirect:https://github.com/login/oauth'
    )
    expect(signInSocial).toHaveBeenCalledWith(
      expect.objectContaining({
        body: {
          provider: 'github',
          callbackURL: '/admin',
          errorCallbackURL: '/auth/sign-in',
        },
      })
    )
  })

  it('applies the same limit as /api/auth/sign-in/social: 3 starts per 10 seconds per address', async () => {
    from('203.0.113.2')
    for (let attempt = 0; attempt < 3; attempt++) {
      await expect(startSocialSignIn('google', '/admin')).rejects.toThrow(
        'redirect:https://github.com/login/oauth'
      )
    }
    await expect(startSocialSignIn('google', '/admin')).rejects.toThrow(
      'redirect:/auth/sign-in?error=too_many_requests'
    )
    // 막힌 호출은 verification 행을 만드는 signInSocial까지 가지 않는다.
    expect(signInSocial).toHaveBeenCalledTimes(3)

    from('203.0.113.3')
    await expect(startSocialSignIn('google', '/admin')).rejects.toThrow(
      'redirect:https://github.com/login/oauth'
    )
  })

  it('reports a start failure with a code, not free text', async () => {
    from('203.0.113.4')
    signInSocial.mockResolvedValue({ url: undefined })
    await expect(startSocialSignIn('github', '/admin')).rejects.toThrow(
      'redirect:/auth/sign-in?error=github_start_failed'
    )
  })

  it('uses one roomy shared limit when the client address cannot be resolved', async () => {
    options.advanced = { ipAddress: { disableIpTracking: true } }
    for (let attempt = 0; attempt < 30; attempt++) {
      await expect(startSocialSignIn('github', '/admin')).rejects.toThrow(
        'redirect:https://github.com/login/oauth'
      )
    }
    await expect(startSocialSignIn('github', '/admin')).rejects.toThrow(
      'redirect:/auth/sign-in?error=too_many_requests'
    )
  })
})
