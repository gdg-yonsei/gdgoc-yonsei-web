# 개발 환경

## 1. 준비물

| 도구    | 버전                              | 비고                       |
| ------- | --------------------------------- | -------------------------- |
| Node.js | `package.json`의 `engines.node`   |                            |
| pnpm    | `package.json`의 `packageManager` | `corepack enable`로 맞춘다 |

## 2. 처음 실행

```bash
git clone https://github.com/gdg-yonsei/gdgoc-yonsei-web.git
cd gdgoc-yonsei-web
pnpm install
cp .env.example .env      # 값 채우기(아래 표)
pnpm db:migrate           # 로컬 D1(.cloudflare/state)에 마이그레이션 적용
pnpm db:seed              # (선택) 개발용 데이터
pnpm dev                  # http://localhost:3000
```

DB를 따로 설치하지 않는다. `pnpm dev`는 vinext가 앱을 로컬 Workers 런타임(workerd)에서 띄우고, D1은 `.cloudflare/state`의 파일이다.

> `pnpm db:*` 명령, 시드, e2e는 이 컴퓨터의 D1 파일만 연다. 원격 DB의 주소를 받지 않으므로 운영 DB를 바꿀 수 없다.

## 3. 환경 변수

| 변수                                                                        | 필수      | 용도                                                                                    |
| --------------------------------------------------------------------------- | --------- | --------------------------------------------------------------------------------------- |
| `BETTER_AUTH_SECRET`                                                        | 예        | 세션·JWT·MCP 업로드 토큰 서명 키(32자 이상)                                             |
| `BETTER_AUTH_URL`                                                           | 예        | 인증 서버 origin(로컬은 `http://localhost:3000`). MCP 리소스 URL도 여기서 만든다        |
| `NEXT_PUBLIC_SITE_URL`                                                      | 예        | 공개 사이트 origin(메타데이터, 사이트맵, 메일 링크)                                     |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`                                  | 로그인 시 | GitHub OAuth 앱. 콜백: `{BETTER_AUTH_URL}/api/auth/callback/github`                     |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`                                  | 로그인 시 | Google OAuth 클라이언트. 콜백: `{BETTER_AUTH_URL}/api/auth/callback/google`             |
| `R2_ACCESS_KEY`, `R2_SECRET_KEY`, `CLOUDFLARE_ACCOUNT_ID`, `R2_BUCKET_NAME` | 업로드 시 | Cloudflare R2                                                                           |
| `NEXT_PUBLIC_IMAGE_URL`                                                     | 업로드 시 | R2 버킷 공개 도메인                                                                     |
| `GSC_CLIENT_EMAIL`, `GSC_PRIVATE_KEY`, `GSC_SITE_URL`                       | 아니오    | Search Console 연동(GYMS 분석 검색 탭·MCP). 설정 방법: `docs/architecture/analytics.md` |

환경 변수는 `lib/server/env-core.ts`의 기능별 함수로 검증한다. 그 기능을 처음 쓸 때 빠진 값을 알려 주므로,
R2 값이 없어도 공개 페이지 개발은 할 수 있다. 쓰지 않는 선택 값은 빈 글자로 두지 말고 지운다. 빈 글자는 잘못된 값으로 본다.

운영 Worker의 값은 `.env`가 아니라 `cloudflare.config.ts`(공개 값)와 `wrangler secret put`(비밀값)에 있다.

## 4. 자주 쓰는 명령

| 명령                                | 설명                                                                                              |
| ----------------------------------- | ------------------------------------------------------------------------------------------------- |
| `pnpm dev`                          | 개발 서버(vinext, 로컬 workerd)                                                                   |
| `pnpm test`                         | Vitest 단위·컴포넌트 테스트                                                                       |
| `pnpm test:types`                   | 라우트 타입 생성 후 `tsc --noEmit`                                                                |
| `pnpm lint`                         | ESLint(CI는 `--max-warnings=0`)                                                                   |
| `pnpm format`                       | Prettier 전체 적용(CI는 PR에서 바뀐 파일만 검사)                                                  |
| `pnpm db:generate`                  | `db/schema` 변경으로 마이그레이션 SQL 생성                                                        |
| `pnpm db:migrate`                   | 로컬 D1에 마이그레이션 적용                                                                       |
| `pnpm db:seed`                      | 개발용 데이터(아래)                                                                               |
| `pnpm email:dev`                    | React Email 미리보기 서버(`emails/`)                                                              |
| `pnpm test:e2e`                     | Playwright(아래)                                                                                  |
| `pnpm perf:measure` / `perf:budget` | 성능 측정·예산(`PERF_BASE_URL`에 배포된 주소를 준다. 로컬 미리보기는 압축하지 않아 예산을 넘는다) |

커밋 전에는 `pnpm test:types && pnpm lint --max-warnings=0 && pnpm test`를 통과시킨다.

## 5. DB 스키마 바꾸기

1. `db/schema/*.ts`를 고친다.
2. `pnpm db:generate`로 `drizzle/`에 새 SQL과 journal 항목을 만든다.
3. 생성된 SQL을 읽어 본다. 데이터를 지우거나 다시 쓰는 변경이면 CI가 막는다(`migration:destructive-ok` 라벨 필요).
4. 로컬 D1에 `pnpm db:migrate`. 운영 D1에는 배포하기 전에 `cf d1 migrations apply`로 적용한다([`architecture/ci-cd.md`](./architecture/ci-cd.md)).
5. **이미 머지된 마이그레이션 파일은 절대 고치지 않는다.** 운영에는 이미 적용되어 있어 고쳐도 다시 실행되지 않는다.

`drizzle/postgres-archive/`는 PostgreSQL 시절의 마이그레이션이다. 데이터를 옮기는 스크립트와 그 테스트만 쓰고 적용하지 않는다.

D1에서 다른 점:

- 시각은 UTC 밀리초 정수로 저장하고 TS에서는 `Date`다(`db/columns.ts`). SQL로 직접 볼 때는 `datetime("createdAt" / 1000, 'unixepoch', '+9 hours')`처럼 바꾼다.
- 여러 문장에 걸친 트랜잭션과 잠금이 없다. 함께 성공하거나 실패해야 하는 쓰기는 `db/batch.ts`의 `runBatch`로 묶고, 앞서 읽은 조건은
  `guard`로 같은 배치 안에서 다시 확인한다. 어긋나면 배치 전체가 취소된다.
- 쿼리 하나의 매개변수는 100개까지다. 긴 목록과 여러 행 넣기는 `inList`·`insertAll`을 쓴다.

## 6. 개발용 시드

`pnpm db:seed`(`scripts/seed-dev.ts`)는 기수 하나, 파트 7개, 멤버, 프로젝트 8개, 약 60개 세션을 넣는다.

- 다시 실행해도 된다. `dev-seed-` 표시가 붙은 이전 시드 행만 지우고 다시 넣는다(TRUNCATE하지 않음).
- 개발 서버가 쓰는 로컬 D1에 넣는다. 아직 적용하지 않은 마이그레이션도 함께 적용한다.
- e2e는 자기 DB를 따로 쓰므로 시드 데이터를 지우지 않는다.

## 7. E2E 테스트

```bash
pnpm test:e2e:install     # 처음 한 번: Chromium
pnpm test:e2e             # Worker를 빌드해 3100 포트의 로컬 workerd에서 실행
```

- 시작할 때 `.cloudflare/e2e/<포트>`의 D1을 비우고 새로 채운다. 이 컴퓨터의 파일만 열므로 2026-09-25 운영 DB 초기화 사고 같은 일은
  생기지 않고, 개발용 D1도 그대로다.
- 설정값은 모두 가짜다(`tests/e2e/setup/worker-env.ts`). `.env`의 값보다 우선한다.
- `PORT`를 다르게 주면 여러 벌을 동시에 돌릴 수 있다. DB와 결과 폴더가 포트마다 따로다.
- 패스키 테스트 때문에 `127.0.0.1`이 아니라 `localhost`를 쓴다(WebAuthn은 IP를 허용하지 않는다).

## 8. 로컬에서 MCP 확인

1. `.env`의 `BETTER_AUTH_URL`을 `http://localhost:3000`으로 두고 `pnpm dev`.
2. `claude mcp add --transport http gyms-local http://localhost:3000/api/mcp`
3. `/mcp` → Authenticate → 브라우저에서 로그인·동의.

## 9. 문제 해결

| 증상                                    | 확인할 것                                                                                                                                                             |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `X is not set in environment variables` | `.env`에 그 값이 있는지. 기능별로 처음 쓸 때 검사한다                                                                                                                 |
| 로그인 후 403                           | 새 계정은 `UNVERIFIED`다. DB에서 `user.role`을 `LEAD`로 바꾸거나 다른 관리자가 승인                                                                                   |
| 최고관리자 화면을 로컬에서 보고 싶음    | 프로필에서 패스키를 등록한 뒤 로컬 D1에서 `user.isSuperAdmin`을 1로 바꾼다([`auth-and-permissions.md`](./architecture/auth-and-permissions.md#최고관리자의-2차-인증)) |
| 관리자 화면 목록이 비어 있음            | 사이드바의 기수 범위. LEAD가 아니면 자신이 속한 파트의 기수만 보인다                                                                                                  |
| 공개 페이지에 수정이 안 보임            | 개발 모드에서도 캐시가 동작한다. 관리자 사이드바의 새로고침 버튼(CORE·LEAD) 또는 서버 재시작                                                                          |
| 이미지 업로드 실패                      | R2 환경 변수, 버킷 CORS(PUT 허용), `lib/image-url.ts`의 `REMOTE_IMAGE_SOURCES`                                                                                        |
| `no such table`                         | 로컬 D1에 마이그레이션이 적용됐는지(`pnpm db:migrate`) 확인                                                                                                           |
