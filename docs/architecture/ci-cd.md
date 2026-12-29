# CI/CD

## 흐름

```text
PR ──► CI (ci.yml) ───────────────────────────► 필수 체크 "CI passed" ──► merge(운영은 바뀌지 않는다)

사람이 실행 ──► CD (cd.yml): CI ──► 빌드 ──► D1 마이그레이션 ──► Worker 배포 ──► 스모크 테스트(운영)
```

- **CI**는 모든 PR과 merge queue에서 돌고, CD가 배포 전에 한 번 더 돌린다.
- **CD**는 **Actions → CD → Run workflow**로만 시작한다. `main`에서 실행했을 때만 배포한다.
- **CodeQL**(`codeql.yml`)은 PR, `main`, 매주 JS/TS와 workflow 자체를 검사한다.
- **Dependabot**(`.github/dependabot.yml`)은 매주 npm과 Actions 업데이트를 묶어 PR을 연다.

## CI 작업

| 작업                            | 잡아내는 것                                                                                                                                                                                                                                                                                           |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Typecheck, lint, format, schema | `tsc`, ESLint(경고 0), PR이 바꾼 파일의 Prettier. `db/schema`를 바꾸고 마이그레이션을 커밋하지 않은 경우(배포는 커밋된 마이그레이션만 적용하므로 새 코드가 운영 DB에 없는 컬럼을 읽게 된다), `package.json`과 다른 버전을 조용히 고정하는 `pnpm-workspace.yaml` overrides, 위험한 마이그레이션(아래). |
| Unit tests                      | Vitest와 커버리지 보고(작업 요약, `coverage` 아티팩트).                                                                                                                                                                                                                                               |
| Migration upgrade path          | base 리비전의 코드로 로컬 D1을 만들고 시드한 뒤, 이 리비전의 마이그레이션을 얹는다. 다시 한 번 실행해(멱등이어야 함) 새 코드로 시드한다.                                                                                                                                                              |
| E2E (built Worker)              | `pnpm test:e2e`: 가짜 설정값으로 Worker를 빌드해 로컬 workerd에서 돌린다. Worker가 예상하지 못한 오류를 남겨도 실패한다. 실패하면 trace·영상·보고서를 올린다.                                                                                                                                         |
| Dependency security             | `dependency-review`가 high/critical 취약점이 있는 의존성을 추가하는 PR을 실패시킨다. `pnpm audit`은 보고만 한다.                                                                                                                                                                                      |
| Workflow lint                   | `.github/workflows`에 `actionlint`.                                                                                                                                                                                                                                                                   |
| CI passed                       | 위 작업들을 모은다. 브랜치 보호에는 **이 체크 하나만** 필수로 지정한다.                                                                                                                                                                                                                               |

CI는 실제 비밀값을 보지 않는다. `ci.yml`과 `tests/e2e/setup/worker-env.ts`의 값은 모두 자리 표시자이고, DB 쓰기는 러너 안의 로컬
D1 파일(`.cloudflare/`)로 간다.

성능 예산은 CI에서 재지 않는다. 로컬 미리보기는 응답을 압축하지 않아 모든 페이지가 예산을 넘는다. 배포한 뒤
`PERF_BASE_URL=<주소> PERF_OUTPUT=report.json pnpm perf:measure`와 `pnpm perf:budget report.json`으로 잰다.

## 마이그레이션 규칙 (`scripts/ci/check-migrations.mjs`)

CD는 새 Worker를 올리기 전에 마이그레이션을 적용하고, 자동 롤백은 없다. 그동안 옛 코드가 새 스키마로 돈다. 그래서 다음이면 실패한다.

- journal과 `.sql` 파일이 맞지 않거나, 새 journal 항목의 `when`이 앞선 모든 항목보다 새롭지 않을 때
  (drizzle은 최신 DB에서 그 마이그레이션을 건너뛴다)
- base 브랜치에 이미 있는 마이그레이션을 고쳤을 때
- 새 마이그레이션이 테이블·컬럼·타입을 지우거나, TRUNCATE·DELETE를 하거나, 컬럼 타입을 바꿀 때.
  백업이 있을 때만 PR 라벨 `migration:destructive-ok`를 붙이고 실패한 CI 작업을 다시 실행한다(라벨을 붙여도
  새 실행이 시작되지 않는다).

이름 변경, `SET NOT NULL`, `NOT VALID` 없는 제약, 기존 테이블에 `CONCURRENTLY` 없는 인덱스는 경고만 한다.

## 처음 한 번 설정

1. **첫 배포는 손으로 한다.** 비밀값을 함께 넣어야 한다([`cloudflare-cutover.md`](../cloudflare-cutover.md#비밀값과-배포)). CD는 Worker에 이미 있는
   비밀값을 그대로 이어 쓰고, 그 값을 알지 못한다.
2. **GitHub → Settings → Environments → `production`.**
   - Secret `CLOUDFLARE_API_TOKEN`: 이 계정의 Workers, D1, R2, Durable Object를 고칠 수 있는 토큰
   - Variable `CLOUDFLARE_ACCOUNT_ID`
   - 필수 검토자를 지정하면 배포마다 사람이 승인한다.
3. **`main` 브랜치 보호.** PR과 상태 체크 **CI passed**를 필수로 한다.
4. **라벨.** `migration:destructive-ok`, Dependabot용 `dependencies`, `ci`를 만든다.

옛 서버의 Dokploy **Auto Deploy는 2026-12-30에 껐다**. 다시 켜면 `main`에 머지할 때 Worker용 코드를 옛 서버에 올리려고 한다.
`DOKPLOY_API_KEY`, `DOKPLOY_URL`, `DOKPLOY_APPLICATION_ID`는 이제 쓰지 않으므로 지운다.

## 수동 실행

- **Actions → CD → Run workflow**에서 _smoke-only_를 고르면 배포 없이 운영을 점검한다.
- `node scripts/ci/smoke-test.mjs https://gdgoc.yonsei.ac.kr`로 같은 검사를 로컬에서 돌린다. GET 요청만 보낸다.

## 손으로 배포하기

CD가 하는 일과 같다. 비밀값과 되돌리기는 [`cloudflare-cutover.md`](../cloudflare-cutover.md)에 있다.

```bash
export CLOUDFLARE_ACCOUNT_ID=<계정 ID>
pnpm build --mode production
npx cf deploy --prebuilt --mode production --dry-run
npx cf d1 migrations apply <db/d1-database.ts의 id> --dir drizzle
npx cf deploy --prebuilt --mode production
```

- `pnpm build`는 D1을 바꾸지 않고 읽지도 않는다.
- 시험 배포는 `--mode preview`로 빌드한다([`cloudflare-preview.md`](../cloudflare-preview.md)). 다른 모드의 빌드를 올리려고 하면 `cf`가 거절한다.
