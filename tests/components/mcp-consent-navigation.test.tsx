import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'

const TARGET = 'http://127.0.0.1:33418/?code=once'

// 인가 코드는 한 번만 쓸 수 있고, 데스크톱 앱은 콜백을 한 번 받으면 포트를 닫는다.
// 실제 인증 클라이언트까지 함께 돌려 이동이 정확히 한 번인지 본다(라이브러리도 스스로 이동한다).
describe('MCP consent navigation', () => {
  const visits: string[] = []
  const original = window.location

  beforeEach(() => {
    visits.length = 0
    const { origin, pathname } = original
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: {
        origin,
        pathname,
        search: '?client_id=app&sig=1',
        assign: (url: string) => visits.push(url),
        get href() {
          return original.href
        },
        set href(url: string) {
          visits.push(url)
        },
      },
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: original,
    })
  })

  it('opens the callback exactly once', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve(Response.json({ redirect: true, url: TARGET }))
      )
    )
    // 인증 클라이언트는 읽힐 때의 fetch를 잡아 둔다. 바꿔 넣은 뒤에 읽는다.
    const { default: ConsentForm } =
      await import('@/app/(admin)/auth/mcp-consent/consent-form')
    render(
      <ConsentForm
        locale={'en'}
        clientName={'Claude'}
        destination={{ kind: 'device', address: 'http://127.0.0.1:33418' }}
        metadataHost={null}
        requestedScopes={['gyms:read']}
        selectableScopes={['gyms:read']}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: 'Deny' }))

    await waitFor(() => expect(visits).toContain(TARGET))
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(visits).toEqual([TARGET])
  })
})
