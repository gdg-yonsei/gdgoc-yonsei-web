/** 메일은 응답 뒤에 나가므로 실패해도 화면에는 성공으로 보인다. 실제 Worker가 그려 보낸 것을 받아 확인한다. */
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { authSessions } from '../../db/schema/auth-sessions'
import { generations } from '../../db/schema/generations'
import { parts } from '../../db/schema/parts'
import { sessions } from '../../db/schema/sessions'
import { users } from '../../db/schema/users'
import { usersToParts } from '../../db/schema/users-to-parts'
import { createSession } from './admin-crud/helpers'
import { e2eDatabase as db } from './helpers/database'
import { sessionCookie } from './helpers/session-cookie'
import { expect, test } from './helpers/test'
import { receivedMail } from './helpers/received-mail'
import { E2E_BASE_URL } from './setup/worker-env'

const run = randomUUID().slice(0, 8)
const lead = { id: `mail-lead-${run}`, email: `mail-lead-${run}@example.com` }
const member = {
  id: `mail-member-${run}`,
  email: `mail-member-${run}@example.com`,
}
const generation = `mail-gen-${run}`
const sessionId = randomUUID()
const startAt = new Date(Date.UTC(2027, 2, 20, 10))
const endAt = new Date(Date.UTC(2027, 2, 20, 12))
let partId: number

const signIn = (user: { id: string }) => sessionCookie(`token-${user.id}`)

function expectedHtml(template: string, props: object) {
  return execFileSync(
    'node_modules/.bin/tsx',
    ['tests/e2e/setup/render-mail.ts', template, JSON.stringify(props)],
    { encoding: 'utf8' }
  )
}

test.beforeAll(async () => {
  const profile = {
    emailVerified: true,
    firstName: 'Mail',
    lastName: 'Tester',
    firstNameKo: '메일',
    lastNameKo: '시험',
    major: 'Computer Science',
    studentId: 2025999999,
    telephone: '01012345678',
  }
  await db.insert(users).values([
    { ...lead, ...profile, name: '메일 리드', role: 'LEAD' },
    { ...member, ...profile, name: '메일 멤버', role: 'MEMBER' },
  ])
  await db.insert(authSessions).values(
    [lead, member].map(({ id }) => ({
      id: `session-${id}`,
      token: `token-${id}`,
      userId: id,
      expiresAt: new Date('2099-01-01T00:00:00Z'),
    }))
  )
  const [row] = await db
    .insert(generations)
    .values({
      name: generation,
      startDate: '2027-01-01',
      endDate: '2027-12-31',
    })
    .returning({ id: generations.id })
  const [part] = await db
    .insert(parts)
    .values({
      name: '메일 파트',
      description: 'Mail part',
      generationsId: row!.id,
      displayOrder: 1,
    })
    .returning({ id: parts.id })
  partId = part!.id
  await db.insert(usersToParts).values([
    { userId: lead.id, partId, userType: 'Core' },
    { userId: member.id, partId, userType: 'Primary' },
  ])
  await db.insert(sessions).values({
    id: sessionId,
    name: 'Mail Session',
    nameKo: '메일 세션',
    description: 'Mail session',
    descriptionKo: '메일 세션입니다.',
    mainImage: '/session-default.png',
    images: [],
    authorId: lead.id,
    partId,
    internalOpen: true,
    location: 'Room 1',
    locationKo: '1호',
    startAt,
    endAt,
    maxCapacity: 20,
  })
})

test('a new session is announced to the members of its generation', async ({
  context,
  page,
}) => {
  await context.addCookies([signIn(lead)])
  const name = `Mail Session ${run}`
  await createSession(page, name, { partId, participantId: lead.id })

  const mail = await receivedMail(member.email)
  expect(mail.subject).toBe(`[GDGoC Yonsei] ${name} 세션 참가 신청`)
  const [, created] = /\/admin\/sessions\/([0-9a-f-]{36})\/register/.exec(
    mail.html
  )!
  expect(mail.html).toBe(
    expectedHtml('new-session', {
      session: {
        name,
        location: '501호',
        startAt: startAt.toISOString(),
        endAt: endAt.toISOString(),
        leftCapacity: 19,
      },
      part: '메일 파트',
      generation,
      registerUrl: `${E2E_BASE_URL}/admin/sessions/${created}/register`,
    })
  )
  expect(mail.html).toContain('새로운 세션이 생성되었습니다')
  expect(mail.text).toContain('세션 참가하기')
  expect(mail.text).not.toContain('<')
  expect(mail.from).toContain('gdgoc.yonsei@moveto.kr')
})

test('a registration is reported to the author of the session', async ({
  context,
  page,
}) => {
  await context.addCookies([signIn(member)])
  await page.goto(`/admin/sessions/${sessionId}/register`)
  await page.getByRole('button', { name: 'Register' }).click()
  await expect(page).not.toHaveURL(/\/register$/)

  const mail = await receivedMail(lead.email)
  expect(mail.subject).toBe('[GDGoC Yonsei] 새로운 참가자가 등록했습니다.')
  expect(mail.html).toBe(
    expectedHtml('new-participant', {
      session: {
        name: '메일 세션',
        location: '1호',
        startAt: startAt.toISOString(),
        endAt: endAt.toISOString(),
        leftCapacity: 19,
      },
      participantName: '메일 멤버',
    })
  )
  expect(mail.html).toContain('메일 멤버')
})

test('an email change is confirmed from the new address and reported to the old one', async ({
  context,
  page,
}) => {
  await context.addCookies([signIn(member)])
  const next = `mail-next-${run}@example.com`
  await page.goto('/admin/profile/edit')
  await page.locator('input[name="email"]').fill(next)
  await page.getByRole('button', { name: 'Submit' }).click()
  await expect(page).toHaveURL(/\/admin\/profile$/)

  const confirmation = await receivedMail(next)
  expect(confirmation.subject).toBe('[GDGoC Yonsei] 이메일 주소 변경 확인')
  const [confirmUrl] =
    /http:\/\/localhost:\d+\/auth\/email-change\?token=[\w-]{43}/.exec(
      confirmation.html
    )!
  expect(confirmation.html).toBe(expectedHtml('email-change', { confirmUrl }))
  expect(confirmation.html).toContain('변경 확인하기')
  expect(confirmation.text).toContain(confirmUrl)

  await page.goto(confirmUrl, { waitUntil: 'networkidle' })
  await page.getByRole('button', { name: 'Confirm the change' }).click()
  await expect(page.getByRole('status')).toHaveText(
    'Your sign-in email has been changed.'
  )

  // 이 주소로는 세션 안내도 온다. 제목으로 고른다.
  const notice = await receivedMail(
    member.email,
    '[GDGoC Yonsei] 로그인 이메일이 바뀌었습니다'
  )
  expect(notice.html).toBe(
    expectedHtml('email-changed', { maskedNewEmail: 'm***@e***' })
  )
  expect(notice.html).not.toContain(next)
})
