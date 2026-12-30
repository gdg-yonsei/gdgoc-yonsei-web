// @vitest-environment node
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'
import { afterAll, describe, expect, it } from 'vitest'
import { readMigrations } from '@/scripts/lib/local-d1'

const miniflare = new Miniflare(
  convertV4MiniflareOptions({
    modules: true,
    script: 'export default { fetch: () => new Response(null) }',
    d1Databases: { DB: 'super-admin-migration' },
  })
)
afterAll(() => miniflare.dispose())

describe('0001_super_admin', () => {
  it('keeps every existing account and the rows that hang off it', async () => {
    const d1 = await miniflare.getD1Database('DB')
    const [baseline, superAdmin] = await readMigrations()
    const run = (statements: string[]) =>
      d1.batch(statements.map((statement) => d1.prepare(statement)))

    await run(baseline!.statements)
    await run([
      `insert into generations (id, name, startDate) values (1, '25-26', '2026-09-01')`,
      `insert into parts (id, name, generationId) values (1, 'Web', 1)`,
      `insert into user (id, name, email, role) values ('lead', 'Lead', 'lead@example.com', 'LEAD'), ('member', 'Member', 'member@example.com', 'MEMBER')`,
      `insert into session (id, sessionToken, userId, expires) values ('s1', 't1', 'lead', 1)`,
      `insert into users_to_parts (user_id, part_id) values ('lead', 1), ('member', 1)`,
    ])
    expect(superAdmin!.statements.join('\n')).not.toMatch(/\bDROP\b/i)
    await run(superAdmin!.statements)

    const all = async (query: string) => (await d1.prepare(query).all()).results
    expect(
      await all('select id, role, isSuperAdmin from user order by id')
    ).toEqual([
      { id: 'lead', role: 'LEAD', isSuperAdmin: 0 },
      { id: 'member', role: 'MEMBER', isSuperAdmin: 0 },
    ])
    expect(await all('select id, secondFactorAt from session')).toEqual([
      { id: 's1', secondFactorAt: null },
    ])
    expect(await all('select user_id from users_to_parts')).toHaveLength(2)
  })
})
