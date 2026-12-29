// 빌드 중 적용된 마이그레이션은 자동 롤백되지 않는다. journal·SQL은 일대일 순서로 맞추며 base 이력은 고치지 않는다.
// 파괴적 새 마이그레이션은 migration:destructive-ok 라벨(ALLOW_DESTRUCTIVE_MIGRATION=true)이 필요하다.
import { execFileSync } from 'node:child_process'
import { appendFileSync, existsSync, readFileSync, readdirSync } from 'node:fs'

const MIGRATIONS_DIR = 'drizzle'
const JOURNAL = `${MIGRATIONS_DIR}/meta/_journal.json`
const baseRef = process.argv[2]
const allowDestructive = process.env.ALLOW_DESTRUCTIVE_MIGRATION === 'true'

const BLOCKING = [
  // SQLite에서 열 형식·제약을 바꾸면 drizzle-kit이 표를 새로 만들고 옛 표를 지운다. D1은 마이그레이션 안에서
  // 외래 키 검사를 끌 수 없어, 지우는 표를 cascade로 가리키는 행도 함께 지워진다.
  [
    /\bDROP\s+TABLE\b/i,
    'drops a table; D1 keeps foreign keys on, so rows that reference it with ON DELETE CASCADE are deleted too',
  ],
  [/\bDROP\s+COLUMN\b/i, 'drops a column'],
  [/\bDELETE\s+FROM\b/i, 'deletes rows'],
]

// 문장(statement) 단위로 검사한다. 같은 마이그레이션에서 만든 테이블에 대한 문장은 건너뛴다.
// 빈 테이블에는 검증할 것이 없다.
const WARNINGS = [
  [
    /\bRENAME\b/i,
    'renames an object: the old code keeps serving while the migration runs and will query the old name',
  ],
  [
    /\bCREATE\s+UNIQUE\s+INDEX\b/i,
    'adds a unique index: the deploy fails if production has duplicate rows',
  ],
]

const errors = []
const warnings = []
const summary = []

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8' }).trim()
}

function stripComments(sql) {
  return sql.replace(/--.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')
}

const mergeBase = baseRef ? git('merge-base', baseRef, 'HEAD') : null

const journal = JSON.parse(readFileSync(JOURNAL, 'utf8'))
const journalTags = journal.entries.map((entry) => entry.tag)
const sqlTags = readdirSync(MIGRATIONS_DIR)
  .filter((name) => name.endsWith('.sql'))
  .map((name) => name.replace(/\.sql$/, ''))
  .sort()

for (const tag of sqlTags) {
  if (!journalTags.includes(tag)) {
    errors.push([
      `${MIGRATIONS_DIR}/${tag}.sql`,
      'is not listed in meta/_journal.json, so the next drizzle-kit generate ignores it',
    ])
  }
}
let previousTag = ''
journal.entries.forEach((entry, index) => {
  if (!existsSync(`${MIGRATIONS_DIR}/${entry.tag}.sql`)) {
    errors.push([
      JOURNAL,
      `lists ${entry.tag} but ${entry.tag}.sql does not exist`,
    ])
  }
  if (entry.idx !== index) {
    errors.push([
      JOURNAL,
      `entry ${entry.tag} has idx ${entry.idx}, expected ${index}`,
    ])
  }
  // D1은 아직 적용하지 않은 파일을 이름 순서로 적용한다. 이름이 앞서면 새 DB와 운영 DB에서 적용 순서가 달라진다.
  if (entry.tag <= previousTag) {
    errors.push([
      JOURNAL,
      `entry ${entry.tag} sorts before ${previousTag}; D1 applies migrations in file name order`,
    ])
  }
  previousTag = entry.tag
})

if (mergeBase) {
  const changed = git(
    'diff',
    '--name-status',
    mergeBase,
    'HEAD',
    '--',
    // `glob`이 없으면 `*`가 하위 폴더(postgres-archive)까지 잡는다.
    `:(glob)${MIGRATIONS_DIR}/*.sql`
  )
    .split('\n')
    .filter(Boolean)
    .map((line) => line.split('\t'))

  for (const [status, file, renamedTo] of changed) {
    if (status === 'A') {
      const sql = stripComments(readFileSync(file, 'utf8'))
      summary.push(`- \`${file}\` (new)`)
      for (const [pattern, message] of BLOCKING) {
        if (pattern.test(sql)) {
          ;(allowDestructive ? warnings : errors).push([
            file,
            `${message}${allowDestructive ? ' (allowed by label)' : '. Add the PR label `migration:destructive-ok` after confirming a backup exists.'}`,
          ])
        }
      }
      const createdTables = new Set(
        [
          ...sql.matchAll(
            /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["`]?(\w+)["`]?/gi
          ),
        ].map((match) => match[1])
      )
      for (const statement of sql.split(';')) {
        const table = statement.match(
          /(?:ALTER\s+TABLE|\bON)\s+["`]?(\w+)["`]?/i
        )?.[1]
        if (table && createdTables.has(table)) continue
        for (const [pattern, message] of WARNINGS) {
          if (pattern.test(statement)) warnings.push([file, message])
        }
      }
    } else {
      const target = renamedTo ?? file
      summary.push(`- \`${target}\` (${status})`)
      ;(allowDestructive ? warnings : errors).push([
        target,
        'changes a migration that already exists on the base branch; production has applied it, so the change would never run there. Generate a new migration instead.',
      ])
    }
  }
}

for (const [file, message] of warnings) {
  console.log(`::warning file=${file}::${message}`)
}
for (const [file, message] of errors) {
  console.log(`::error file=${file}::${message}`)
}

if (process.env.GITHUB_STEP_SUMMARY) {
  const lines = ['### Migration check', '']
  lines.push(
    summary.length ? 'Migrations changed in this PR:' : 'No migration changes.'
  )
  lines.push(...summary, '')
  for (const [file, message] of errors)
    lines.push(`- ❌ \`${file}\`: ${message}`)
  for (const [file, message] of warnings)
    lines.push(`- ⚠️ \`${file}\`: ${message}`)
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n`)
}

console.log(
  `${sqlTags.length} migrations, ${summary.length} changed, ${errors.length} errors, ${warnings.length} warnings`
)
process.exit(errors.length > 0 ? 1 : 0)
