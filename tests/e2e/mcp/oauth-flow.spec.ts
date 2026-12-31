import { expect, test } from '../helpers/test'
import { readSeededData } from '../helpers/read-seeded-data'
import {
  ADMIN_STORAGE_STATE,
  MEMBER_STORAGE_STATE,
  UNVERIFIED_STORAGE_STATE,
} from '../setup/constants'
import { eq } from 'drizzle-orm'
import { mcpAuditLog } from '../../../db/schema/mcp-audit-log'
import { users } from '../../../db/schema/users'
import { e2eDatabase } from '../helpers/database'
import { connectAs, mcpRequest } from './helpers'

test.describe.configure({ mode: 'serial' })

const ALL_SCOPES = ['gyms:read', 'gyms:write', 'gyms:admin']

test.describe('GYMS MCP over OAuth', () => {
  test('discovery chain points clients at the authorization server', async ({
    baseURL,
  }) => {
    const unauthenticated = await mcpRequest(baseURL!, null, 'tools/list')
    expect(unauthenticated.status).toBe(401)
    expect(unauthenticated.headers.get('www-authenticate')).toContain(
      `resource_metadata="${baseURL}/.well-known/oauth-protected-resource/api/mcp"`
    )

    const resource = await (
      await fetch(`${baseURL}/.well-known/oauth-protected-resource/api/mcp`)
    ).json()
    expect(resource.resource).toBe(`${baseURL}/api/mcp`)
    expect(resource.scopes_supported).toEqual(
      expect.arrayContaining(ALL_SCOPES)
    )

    const issuer = resource.authorization_servers[0] as string
    const issuerPath = new URL(issuer).pathname
    const metadata = await (
      await fetch(
        `${baseURL}/.well-known/oauth-authorization-server${issuerPath}`
      )
    ).json()
    expect(metadata.issuer).toBe(issuer)
    expect(metadata.code_challenge_methods_supported).toContain('S256')
    expect(metadata.registration_endpoint).toBeTruthy()
    expect(metadata.client_id_metadata_document_supported).toBe(true)
  })

  test('LEAD with full scopes sees admin tools, MEMBER does not', async ({
    browser,
    baseURL,
  }) => {
    const lead = await connectAs(
      browser,
      baseURL!,
      ADMIN_STORAGE_STATE,
      ALL_SCOPES
    )
    const claims = JSON.parse(
      Buffer.from(lead.accessToken.split('.')[1]!, 'base64url').toString('utf8')
    ) as {
      exp: number
      iat: number
      aud: string | string[]
      azp?: string
      client_id?: string
    }
    // gyms:admin 이 든 토큰은 15분, 그 외는 1시간.
    expect(claims.exp - claims.iat).toBe(900)
    expect([claims.aud].flat()).toContain(`${baseURL}/api/mcp`)
    expect(claims.azp ?? claims.client_id).toBeTruthy()
    const leadTools = await lead.toolNames()
    expect(leadTools).toEqual(
      expect.arrayContaining([
        'update_member_role',
        'delete_session',
        'create_generation',
      ])
    )

    const member = await connectAs(browser, baseURL!, MEMBER_STORAGE_STATE, [
      'gyms:read',
      'gyms:write',
    ])
    const memberClaims = JSON.parse(
      Buffer.from(member.accessToken.split('.')[1]!, 'base64url').toString(
        'utf8'
      )
    ) as { exp: number; iat: number }
    expect(memberClaims.exp - memberClaims.iat).toBe(3600)
    const memberTools = await member.toolNames()
    expect(memberTools).toEqual(
      expect.arrayContaining(['create_project', 'register_session', 'whoami'])
    )
    expect(memberTools).not.toContain('delete_session')
    expect(memberTools).not.toContain('list_members')
    expect(member.scope.split(' ')).not.toContain('gyms:admin')
  })

  test('UNVERIFIED users are refused on the consent screen', async ({
    browser,
    baseURL,
  }) => {
    await expect(
      connectAs(browser, baseURL!, UNVERIFIED_STORAGE_STATE, ['gyms:read'])
    ).rejects.toThrow(/admin page access/)
  })

  test('session round trip is audited', async ({ browser, baseURL }) => {
    const seeded = await readSeededData()
    const lead = await connectAs(
      browser,
      baseURL!,
      ADMIN_STORAGE_STATE,
      ALL_SCOPES
    )

    const whoami = await lead.call('whoami')
    expect(whoami.structuredContent?.result).toMatchObject({ role: 'LEAD' })

    const created = await lead.call('create_session', {
      name: 'MCP Session',
      nameKo: 'MCP 세션',
      description: 'Created through MCP',
      descriptionKo: 'MCP 로 만든 세션',
      location: 'Room 1',
      locationKo: '1호',
      startAt: '2027-05-01T19:00',
      endAt: '2027-05-01T21:00',
      maxCapacity: 10,
      // 다른 admin spec 처럼 두 번째 기수에만 쓴다. 테스트 API 가 켜진 prod e2e 는
      // 무효화된 공개 페이지 셸을 다시 만들지 않아 첫 기수 공개 페이지 테스트가 깨진다.
      partId: seeded.secondPartId,
    })
    expect(created.isError).toBeFalsy()
    const sessionId = (created.structuredContent?.result as { id: string }).id

    const updated = await lead.call('update_session', {
      sessionId,
      name: 'MCP Session Renamed',
    })
    expect(updated.isError).toBeFalsy()

    const fetched = await lead.call('get_session', { sessionId })
    expect(fetched.structuredContent?.result).toMatchObject({
      name: 'MCP Session Renamed',
      nameKo: 'MCP 세션',
      startAt: '2027-05-01T19:00:00.000Z',
    })

    // 삭제는 MCP 호출만으로 실행되지 않는다. 요청이 남고, 본인이 웹에서 확정해야 지워진다.
    const requested = await lead.call('delete_session', { sessionId })
    expect(requested.isError).toBeFalsy()
    const request = requested.structuredContent?.result as {
      status: string
      requestId: string
      confirmUrl: string
    }
    expect(request.status).toBe('confirmation_required')
    expect(request.confirmUrl).toBe(
      `${baseURL}/admin/mcp/requests#request-${request.requestId}`
    )
    const stillThere = await lead.call('get_session', { sessionId })
    expect(stillThere.isError).toBeFalsy()

    const context = await browser.newContext({
      storageState: ADMIN_STORAGE_STATE,
    })
    try {
      const page = await context.newPage()
      await page.goto(request.confirmUrl)
      const card = page.locator(`#request-${request.requestId}`)
      await expect(card).toContainText('MCP Session Renamed')
      await card.locator('button[value="confirm"]').click()
      await expect(card).toHaveCount(0)
    } finally {
      await context.close()
    }
    const afterConfirm = await lead.call('get_session', { sessionId })
    expect(afterConfirm.isError).toBe(true)

    const rows = await e2eDatabase
      .select({ tool: mcpAuditLog.tool, outcome: mcpAuditLog.outcome })
      .from(mcpAuditLog)
      .where(eq(mcpAuditLog.targetId, sessionId))
      .orderBy(mcpAuditLog.createdAt)
    expect(rows.map((row) => row.tool)).toEqual([
      'create_session',
      'update_session',
      'delete_session:request',
      'delete_session',
    ])
    expect(rows.every((row) => row.outcome === 'ok')).toBe(true)
  })

  // Claude 앱처럼 파일을 직접 보낼 수 없는 클라이언트의 흐름. 브라우저가 로컬 R2로 바로 올린다.
  test('images uploaded through the link can be saved in a session', async ({
    browser,
    baseURL,
  }) => {
    const seeded = await readSeededData()
    const lead = await connectAs(
      browser,
      baseURL!,
      ADMIN_STORAGE_STATE,
      ALL_SCOPES
    )
    const link = (
      await lead.call('get_image_upload_link', { target: 'sessions' })
    ).structuredContent?.result as { uploadUrl: string; since: string }
    expect(link.uploadUrl).toBe(`${baseURL}/auth/image-upload?target=sessions`)
    const uploaded = async () =>
      (
        await lead.call('list_uploaded_images', {
          target: 'sessions',
          since: link.since,
        })
      ).structuredContent?.result as { images: { url: string }[] }
    expect((await uploaded()).images).toEqual([])

    const context = await browser.newContext({
      storageState: ADMIN_STORAGE_STATE,
    })
    try {
      const page = await context.newPage()
      await page.goto(link.uploadUrl)
      await page
        .locator('input[type="file"]')
        .setInputFiles(['public/session-default.png', 'public/gdgoc-logo.png'])
      await expect(page.getByRole('status')).toContainText('2 images uploaded')
    } finally {
      await context.close()
    }

    const { images } = await uploaded()
    expect(images).toHaveLength(2)
    const created = await lead.call('create_session', {
      name: 'Linked upload',
      nameKo: '링크 업로드',
      description: 'Images from the upload page',
      descriptionKo: '업로드 화면에서 온 이미지',
      location: 'Room 1',
      locationKo: '1호',
      startAt: '2027-05-02T19:00',
      endAt: '2027-05-02T21:00',
      maxCapacity: 10,
      partId: seeded.secondPartId,
      mainImage: images[0]!.url,
      contentImages: [images[1]!.url],
    })
    expect(created.isError).toBeFalsy()
  })

  test('a read-only token cannot call write tools', async ({
    browser,
    baseURL,
  }) => {
    const reader = await connectAs(browser, baseURL!, ADMIN_STORAGE_STATE, [
      'gyms:read',
    ])
    expect(await reader.toolNames()).not.toContain('create_session')
    const { body } = await reader.rawCall('tools/call', {
      name: 'create_session',
      arguments: {},
    })
    expect(body?.error ?? body?.result?.isError).toBeTruthy()
  })

  test('demoting a member revokes MCP access on the next request', async ({
    browser,
    baseURL,
  }) => {
    const seeded = await readSeededData()
    const member = await connectAs(browser, baseURL!, MEMBER_STORAGE_STATE, [
      'gyms:read',
    ])
    expect((await member.rawCall('tools/list')).status).toBe(200)

    const setRole = (role: 'UNVERIFIED' | 'MEMBER') =>
      e2eDatabase
        .update(users)
        .set({ role })
        .where(eq(users.id, seeded.memberUserId))
    try {
      await setRole('UNVERIFIED')
      expect((await member.rawCall('tools/list')).status).toBe(401)
    } finally {
      await setRole('MEMBER')
    }
  })

  test('disconnecting a client in GYMS rejects its live token at once', async ({
    browser,
    baseURL,
  }) => {
    const member = await connectAs(browser, baseURL!, MEMBER_STORAGE_STATE, [
      'gyms:read',
    ])
    expect((await member.rawCall('tools/list')).status).toBe(200)

    const context = await browser.newContext({
      storageState: MEMBER_STORAGE_STATE,
    })
    try {
      const page = await context.newPage()
      await page.goto(`${baseURL}/admin/profile/mcp`)
      // 스위트 전체가 클라이언트 하나(E2E MCP Client)를 같이 쓰므로 멤버의 연결은 하나다.
      const disconnect = page.getByRole('button', {
        name: 'Disconnect: E2E MCP Client',
      })
      await expect(disconnect).toBeVisible()
      page.once('dialog', (dialog) => void dialog.accept())
      await disconnect.click()
      await expect(page.getByText('No AI tools are connected.')).toBeVisible()
    } finally {
      await context.close()
    }

    // 액세스 토큰(JWT)은 아직 만료되지 않았지만 동의가 사라져 바로 거절된다.
    expect((await member.rawCall('tools/list')).status).toBe(401)
  })
  test('disconnecting rejects outstanding codes and preserves other users and reconnection', async ({
    browser,
    baseURL,
  }) => {
    const lead = await connectAs(browser, baseURL!, ADMIN_STORAGE_STATE, [
      'gyms:read',
    ])
    const pending = connectAs(
      browser,
      baseURL!,
      MEMBER_STORAGE_STATE,
      ['gyms:read'],
      async () => {
        const context = await browser.newContext({
          storageState: MEMBER_STORAGE_STATE,
        })
        try {
          const page = await context.newPage()
          await page.goto(`${baseURL}/admin/profile/mcp`)
          page.once('dialog', (dialog) => void dialog.accept())
          await page
            .getByRole('button', { name: 'Disconnect: E2E MCP Client' })
            .click()
          await expect(
            page.getByText('No AI tools are connected.')
          ).toBeVisible()
        } finally {
          await context.close()
        }
      }
    )
    await expect(pending).rejects.toThrow('"error":"invalid_grant"')
    expect((await lead.rawCall('tools/list')).status).toBe(200)
    const reconnected = await connectAs(
      browser,
      baseURL!,
      MEMBER_STORAGE_STATE,
      ['gyms:read']
    )
    expect((await reconnected.rawCall('tools/list')).status).toBe(200)
  })
})
