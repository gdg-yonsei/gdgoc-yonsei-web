import { eq } from 'drizzle-orm'
import { base32 } from '@better-auth/utils/base32'
import { createOTP } from '@better-auth/utils/otp'
import { authSessions } from '../../db/schema/auth-sessions'
import { users } from '../../db/schema/users'
import { e2eDatabase } from './helpers/database'
import { sessionCookie } from './helpers/session-cookie'
import { expect, test, type Page } from './helpers/test'

const SUPER = 'e2e-super-admin'
const VICTIMS = ['e2e-lead-one', 'e2e-lead-two']

/** 소셜 로그인을 마친 것과 같은 새 로그인 세션으로 바꾼다. */
async function signIn(page: Page, name: string) {
  const token = `${SUPER}-${name}-token`
  await e2eDatabase.insert(authSessions).values({
    id: `${SUPER}-${name}`,
    token,
    userId: SUPER,
    expiresAt: new Date('2099-01-01T00:00:00.000Z'),
  })
  await page.context().clearCookies()
  await page.context().addCookies([sessionCookie(token)])
}

async function addAuthenticator(page: Page) {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('WebAuthn.enable', { enableUI: false })
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      ctap2Version: 'ctap2_1',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      automaticPresenceSimulation: true,
      isUserVerified: true,
    },
  })
}

/** 멤버 화면에서 계정을 지우고, 확인 창이 뜰 때까지 간다. */
async function askToDelete(page: Page, memberId: string) {
  await page.goto(`/admin/members/${memberId}`)
  await page.getByRole('button', { name: 'Delete account' }).click()
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Confirm' })
    .click()
  const dialog = page.getByRole('dialog', { name: 'Confirm this action' })
  await expect(dialog).toBeVisible()
  return dialog
}

const exists = async (id: string) =>
  (
    await e2eDatabase
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, id))
  ).length > 0

// 운영에서 첫 최고관리자를 정하는 순서와 같다: LEAD가 수단을 등록한 뒤 DB에서 임명한다.
test('a super admin verifies at sign-in and again before deleting a LEAD', async ({
  page,
}) => {
  test.setTimeout(120_000)
  await e2eDatabase.insert(users).values(
    [SUPER, ...VICTIMS].map((id) => ({
      id,
      name: `Person ${id}`,
      email: `${id}@example.com`,
      role: 'LEAD' as const,
      // 이름이 비어 있으면 관리자 홈이 프로필 수정 화면으로 보낸다.
      firstName: 'First',
      lastName: 'Last',
      firstNameKo: '이름',
      lastNameKo: '성',
    }))
  )
  await addAuthenticator(page)
  await signIn(page, 'setup')

  await page.goto('/admin/profile')
  page.once('dialog', (dialog) => void dialog.accept())
  await page.getByRole('button', { name: 'Register Passkey' }).click()
  await expect(page.getByText(/^Unnamed passkey/)).toBeVisible()

  await page.getByRole('button', { name: 'Set up authenticator app' }).click()
  const secret = await page.locator('code').innerText()
  const otp = createOTP(base32.decode(secret))
  const step = Math.floor(Date.now() / 30_000)
  await page.getByLabel('6-digit code').fill(await otp.hotp(step))
  await page.getByRole('button', { name: 'Confirm' }).click()
  const recoveryCode = await page
    .getByText(/^[a-z2-7]{4}(-[a-z2-7]{4}){3}$/)
    .first()
    .innerText()

  await e2eDatabase
    .update(users)
    .set({ isSuperAdmin: true })
    .where(eq(users.id, SUPER))

  await test.step('the open session loses access until it is verified', async () => {
    await page.goto('/admin/members')
    await expect(page).toHaveURL(/\/auth\/second-factor\?next=%2Fadmin$/)
    // 화면은 뼈대부터 보내므로 이동은 본문에 실려 온다. 그 본문에 멤버의 데이터가 있으면 안 된다.
    const response = await page.request.get(`/admin/members/${VICTIMS[0]}`)
    expect(await response.text()).not.toContain(`Person ${VICTIMS[0]}`)

    await page.getByRole('button', { name: 'Use a passkey' }).click()
    await expect(page).toHaveURL(/\/(?:en\/)?admin$/)
    await expect(page.getByText('SUPER_ADMIN')).toBeVisible()
  })

  await test.step('deleting a LEAD asks again, and cancelling keeps them', async () => {
    const response = await page.request.get(`/admin/members/${VICTIMS[0]}`)
    expect(await response.text()).toContain(`Person ${VICTIMS[0]}`)
    let dialog = await askToDelete(page, VICTIMS[0]!)
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    expect(await exists(VICTIMS[0]!)).toBe(true)

    dialog = await askToDelete(page, VICTIMS[0]!)
    await dialog.getByRole('button', { name: 'Use a passkey' }).click()
    await expect(page).toHaveURL(/\/admin\/members$/)
    expect(await exists(VICTIMS[0]!)).toBe(false)
  })

  await test.step('codes work the same way in another sign-in', async () => {
    await signIn(page, 'codes')
    await page.goto('/admin')
    await expect(page).toHaveURL(/\/auth\/second-factor/)
    const code = page.getByLabel('Authenticator code or recovery code')
    await code.fill('000000')
    await page.getByRole('button', { name: 'Verify code' }).click()
    await expect(
      page.getByText('The code is not correct.', { exact: false })
    ).toBeVisible()
    // 시계가 한 칸 어긋난 기기의 코드도 받는다. 등록할 때 쓴 칸은 다시 쓸 수 없다.
    await code.fill(await otp.hotp(Math.floor(Date.now() / 30_000) + 1))
    await page.getByRole('button', { name: 'Verify code' }).click()
    await expect(page).toHaveURL(/\/(?:en\/)?admin$/)
    await expect(page.getByText('SUPER_ADMIN')).toBeVisible()

    const dialog = await askToDelete(page, VICTIMS[1]!)
    await dialog
      .getByLabel('Authenticator code or recovery code')
      .fill(recoveryCode)
    await dialog.getByRole('button', { name: 'Verify code' }).click()
    await expect(page).toHaveURL(/\/admin\/members$/)
    expect(await exists(VICTIMS[1]!)).toBe(false)
  })
})
