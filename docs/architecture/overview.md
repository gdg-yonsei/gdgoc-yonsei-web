# 시스템 아키텍처 개요

GDGoC Yonsei 웹은 하나의 Next.js 16 앱 안에 세 가지 제품을 담고 있다. 앱은 vinext로 빌드해 Cloudflare Workers에서 돈다.

| 제품                | 경로                                   | 사용자                           | 성격                                                 |
| ------------------- | -------------------------------------- | -------------------------------- | ---------------------------------------------------- |
| 공개 사이트         | `/{en,ko}/...`                         | 누구나                           | 세션·프로젝트·멤버 기록, 캘린더. 캐시된 정적 셸 위주 |
| GYMS(관리자 시스템) | `/admin/...` (`/ko/admin`도 같은 화면) | 동아리 멤버                      | 로그인 필요, 역할별 권한, 캐시하지 않음              |
| GYMS MCP            | `/api/mcp`                             | MCP 클라이언트(Claude, Codex 등) | OAuth 2.1 토큰, 관리자 기능을 도구로 노출            |

세 제품은 같은 DB와 같은 서비스 계층을 공유한다. 관리자 화면과 MCP는 "얇은 어댑터"이고, 권한·검증·캐시
무효화 같은 규칙은 `lib/server/services/admin/*` 한 곳에 있다.

관련 문서

- 코드 배치와 작성 규칙: [`code-organization.md`](./code-organization.md)
- 인증과 권한: [`auth-and-permissions.md`](./auth-and-permissions.md)
- 캐시와 무효화: [`caching.md`](./caching.md)
- 이미지 업로드: [`uploads.md`](./uploads.md)
- MCP 서버: [`mcp.md`](./mcp.md)
- 방문 분석: [`analytics.md`](./analytics.md)
- CI/CD와 배포: [`ci-cd.md`](./ci-cd.md)
- Cloudflare로 옮긴 기록과 되돌리기: [`../cloudflare-cutover.md`](../cloudflare-cutover.md)
- 개발 환경: [`../development.md`](../development.md), 인수인계 메모: [`../handoff.md`](../handoff.md)

## 1. 시스템 구성

```mermaid
flowchart LR
  subgraph Clients
    B[브라우저]
    M[MCP 클라이언트]
  end

  subgraph CF["Cloudflare Worker (gdgoc-yonsei-web)"]
    N["Next.js 16 앱 (vinext)<br/>proxy.ts → App Router"]
    RL["RateLimiter<br/>Durable Object"]
  end

  D1[("D1<br/>Drizzle ORM")]
  R[("Response Store<br/>R2 + Durable Object")]
  IM["Cloudflare Images<br/>이미지 변환"]
  R2[("Cloudflare R2<br/>이미지")]
  EM["Cloudflare Email Service<br/>메일 발송"]
  GH["GitHub / Google<br/>OAuth 로그인"]

  B -->|HTML · RSC · Server Action| N
  B -->|presigned PUT| R2
  M -->|OAuth · JSON-RPC| N
  N --> D1
  N --> R
  N --> RL
  N --> IM
  N --> R2
  N --> EM
  N --> GH
```

- **Worker**: 진입점은 `worker/index.ts`, 바인딩·라우트·Cron은 `cloudflare.config.ts`. 방문마다 다른 isolate가 받을 수 있고 메모리는 isolate마다
  따로라, 모두가 함께 세거나 기억해야 하는 값은 메모리에 두지 않는다. 방문자가 연결을 끊으면 Workers는 요청을 그 자리에서 버리므로,
  저장하는 요청은 `waitUntil`로 끝까지 돌린다.
- **D1**(`gdgoc-yonsei-db`, 바인딩 `DB`): 모든 데이터. SQLite다. 스키마는 `db/schema/*`, 마이그레이션은 `drizzle/`.
- **Response Store**: 페이지 응답과 `use cache: remote` 데이터를 모든 isolate가 공유한다. 본문은 R2(`gdgoc-yonsei-response-store`), 태그와 수명은 Durable Object에 있다([`caching.md`](./caching.md)).
- **RateLimiter**: 로그인·등록·수집·MCP의 호출 제한을 함께 센다(`lib/server/rate-limit/`). 제한과 주소마다 Durable Object 하나다.
- **Cloudflare Images**: 화면의 이미지는 `/_next/image`에서 `cf.image`로 줄이고(`lib/server/images/resized-image.ts`), 소셜 이미지와 메타데이터 정리의 확인은 `IMAGES` 바인딩을 쓴다.
- **Cron**: 매일 03:17(서울)에 `lib/server/maintenance.ts`가 D1을 `gdgoc-yonsei-db-backup` 버킷에 백업한 뒤 정리를 돌린다([`handoff.md`](../handoff.md)의 "백업").
- **Cloudflare R2**: 세션·프로젝트·프로필 이미지. 브라우저가 presigned URL로 직접 올린다.
- **Cloudflare Email Service**(바인딩 `EMAIL`): 세션 알림, 참가 신청, 이메일 변경 메일을 응답 뒤 `after()`로 보낸다(`lib/server/email.ts`). 시험 배포에는 바인딩이 없고, 로컬에서는 보내지 않고 파일로 남긴다.

## 2. 계층 구조

```mermaid
flowchart TB
  P["proxy.ts<br/>언어 리다이렉트 · 관리자 rewrite · 404 확인"]
  subgraph app["app/ (라우트와 UI)"]
    H["(home)/[lang]/*<br/>공개 페이지"]
    A["(admin)/admin/*<br/>관리자 페이지 · actions.ts"]
    API["api/*<br/>업로드 · auth · mcp"]
    C["components/*<br/>공용 UI"]
  end
  subgraph lib["lib/ (도메인과 인프라)"]
    Q["server/queries/public<br/>캐시된 공개 조회"]
    F["server/fetcher/admin<br/>캐시 없는 관리자 조회"]
    S["server/services/admin<br/>쓰기 · 권한 · 검증"]
    MCP["mcp/*<br/>MCP 도구 어댑터"]
    INF["server/cache · storage · email · permission"]
    PURE["site · format · i18n · validations<br/>(순수 함수, 클라이언트도 사용)"]
  end
  DB["db/ (Drizzle 스키마 · 클라이언트)"]

  P --> app
  H --> Q
  A --> F
  A --> S
  API --> S
  API --> MCP --> S
  Q --> DB
  F --> DB
  S --> DB
  S --> INF
  app --> PURE
  lib --> PURE
```

의존 방향은 `app → lib → db` 한쪽이다. `lib/`와 `db/`가 `@/app/*`를 import하면 ESLint가 오류를 낸다
(`eslint.config.mjs`). 클라이언트 컴포넌트는 `server-only` 모듈과 DB를 import할 수 없다.

## 3. 요청 흐름

### 3-1. 공개 페이지 (캐시)

```mermaid
sequenceDiagram
  participant B as 브라우저
  participant P as proxy.ts
  participant Pg as page.tsx (RSC)
  participant Q as queries/public
  participant C as use cache: remote (Response Store)
  participant DB as D1

  B->>P: GET /session/25-26
  P-->>B: 307 /ko/session/25-26 (Accept-Language)
  B->>P: GET /ko/session/25-26
  P->>DB: 기수 존재 확인 (HTML 요청만)
  P->>Pg: 통과
  Pg-->>B: 정적 셸 즉시 전송 (첫 요청에서 그린 캐시)
  Pg->>Q: getSessionArchive(bucket)
  Q->>C: 캐시 조회 (태그·수명 포함)
  alt 캐시 적중
    C-->>Q: 행
  else 캐시 없음
    Q->>DB: SELECT
    Q->>C: 저장 (cacheLife, cacheTag)
  end
  Pg-->>B: Suspense 경계 안 내용 스트리밍
```

- `cacheComponents: true`다. 페이지는 빌드 때 만들지 않고 첫 요청에서 그려 캐시에 둔다. 데이터 부분은 Suspense로 스트리밍한다.
- 공개 조회는 두 언어 값을 한 번에 읽어 캐시하므로 캐시 키에 언어가 없다. 태그는 언어별로 붙는다.
- 세션은 "공개 시각"을 한 시간 단위 버킷으로 캐시 키에 넣어, 시간이 지나 공개되는 세션이 한 시간 안에 보이게 한다.
- 존재하지 않는 기수·상세는 proxy가 DB로 먼저 확인해 진짜 404 상태 코드를 돌려준다(스트리밍 중에는 상태 코드를 바꿀 수 없다).
  요청 헤더·메서드와 무관하게 확인하며 소셜 이미지 URL도 대상이다(이유는 [caching.md](caching.md)의 공개 조회 규칙).
  관리자 상세 화면도 승인된 사용자의 요청이면 같은 방식으로 확인한다. 어떤 라우트와도 맞지 않는 URL은 `app/global-not-found.tsx`가 맡는다.
- API 라우트 핸들러(`/api/admin|auth|mcp|pulse/…`)는 proxy matcher에서 빠져 있다. Next는 proxy가 도는 요청의 본문을 핸들러보다
  먼저 메모리에 담으므로, proxy를 지나면 핸들러가 본문을 읽으며 거는 상한이 소용없다. `app/api`에 폴더를 더하면 `proxy.ts`의
  matcher에도 더한다. 서버 액션의 본문은 1MB까지이고 넘으면 413으로 답한다
  (`tests/e2e/request-limits.spec.ts`).

### 3-2. 관리자 쓰기 (내가 쓴 내용을 바로 보기)

```mermaid
sequenceDiagram
  participant B as 브라우저 (DataForm)
  participant SA as actions.ts (Server Action)
  participant R as runAdminFormAction
  participant S as services/admin/*
  participant DB as D1
  participant I as cache/invalidation
  participant AF as after()

  B->>SA: 폼 제출 (FormData)
  SA->>SA: form-data 파서로 입력 정리
  SA->>R: run(actor => service(...))
  R->>R: getWebActor() (세션 → 역할)
  R->>S: createSession(actor, input)
  S->>S: authorize (스코프 · 역할 · 기수) + zod 검증
  S->>DB: db.batch(조건 재확인 + 행 + 관계 행)
  S->>I: updateTag(...) / revalidateTag(...,'max')
  S->>AF: R2 정리 · 알림 메일 (응답 뒤 실행)
  S-->>R: ServiceResult
  alt 성공
    R-->>B: redirect (언어가 붙은 관리자 경로)
  else 실패
    R-->>B: { error } → 폼 아래 표시
  end
```

- 서비스는 `Actor`를 인자로 받는다. 쿠키나 헤더를 직접 읽지 않으므로 MCP에서도 그대로 쓴다.
- `updateTag`는 Server Action에서만 동작한다. MCP 라우트에서는 같은 무효화 함수가 `revalidateTag(tag, { expire: 0 })`로 바뀐다(`invalidation-context.ts`).
- D1에는 여러 문장에 걸친 트랜잭션과 잠금이 없다. 서비스는 먼저 읽고 검사한 뒤, 쓰기를 `db.batch` 하나로 보내면서 앞서 읽은 조건을 같은 배치에서
  다시 확인한다(`db/batch.ts`의 `guard`). 그 사이에 바뀌었으면 배치 전체가 취소된다.
- 배치가 성공한 뒤에 외부 작업(R2 삭제, 메일)을 `after()`로 실행한다. 배치가 취소되면 외부 작업도 일어나지 않는다.

### 3-3. 이미지 업로드

```mermaid
sequenceDiagram
  participant B as 브라우저
  participant API as /api/admin/*/main-image
  participant R2 as Cloudflare R2
  participant SA as Server Action

  B->>API: POST { fileName }
  API->>API: 권한 확인 · 확장자 검사 · 객체 키 생성
  API-->>B: { uploadUrl (presigned PUT), fileName }
  B->>R2: PUT 파일 (서버를 거치지 않음)
  B->>B: 공개 URL을 숨은 필드에 넣음
  B->>SA: 폼 제출 (이미지 URL 포함)
  SA->>SA: URL → 객체 키 검사 후 저장, 빠진 옛 이미지는 after()로 삭제
```

MCP 업로드(최대 200MB, 외부 URL 가져오기)는 다른 경로를 쓴다. 자세한 내용은 [`uploads.md`](./uploads.md).

### 3-4. MCP OAuth

```mermaid
sequenceDiagram
  participant M as MCP 클라이언트
  participant API as /api/mcp
  participant AS as Better Auth (/api/auth)
  participant U as 사용자 브라우저
  participant S as services/admin/*

  M->>API: POST (토큰 없음)
  API-->>M: 401 + resource_metadata URL
  M->>AS: 메타데이터 조회 · 클라이언트 등록 (DCR 또는 CIMD)
  M->>U: /api/auth/oauth2/authorize 열기
  U->>AS: 로그인 (/auth/sign-in) → 동의 (/auth/mcp-consent)
  AS-->>M: 인가 코드 → 토큰 (PKCE, JWT)
  M->>API: POST tools/call (Bearer)
  API->>API: JWT 검증 → actorFromClaims (역할은 DB에서 매번 읽음)
  API->>S: 도구 → 서비스 호출
  S-->>M: CallToolResult
```

## 4. 디렉터리 지도

```text
proxy.ts                 요청 전처리(언어 리다이렉트, 관리자 rewrite, 404)
auth.ts                  Better Auth 설정(로그인, 패스키, MCP OAuth 인가 서버)
next.config.ts           cacheComponents, cacheLife 프로필, 보안 헤더
vite.config.ts           vinext 빌드, 캐시 저장소, React Compiler
cloudflare.config.ts     Worker의 바인딩, 라우트, Cron, 비밀값 이름
worker/                  Worker 진입점(요청 처리, 하루 한 번 정리)
app/
  (home)/[lang]/         공개 사이트(홈, 세션, 프로젝트, 멤버, 캘린더, 약관). 이 layout이 공개 사이트의 루트 레이아웃
  (admin)/layout.tsx     관리자·로그인 화면의 루트 레이아웃(공통 상위 레이아웃 없음, 공통 메타데이터는 lib/seo/metadata.ts)
  global-not-found.tsx   어떤 라우트와도 맞지 않는 URL의 404 문서
  globals.css            공용 기반 CSS. site.css(공개)·admin.css(관리자)가 불러온다
    _components/home/    홈 섹션과 스크롤 연출(anime.js, WebGL)
  (admin)/admin/         관리자 화면. 리소스별 page/layout/actions/*-table
  (admin)/auth/          로그인, MCP 동의 화면
  api/                   업로드 presign, Better Auth, MCP, 디스커버리 라우트
  components/            공용 UI(admin/, site/, header/, auth/, svg/)
  styles/                공개 사이트 CSS(site-*.css, site.css가 모은다)
lib/
  server/
    services/admin/      쓰기 서비스(권한·검증·배치·무효화). 웹과 MCP가 공유
    queries/public/      공개 조회(use cache: remote)
    fetcher/admin/       관리자 조회(캐시 없음)
    cache/               태그, 수명, 무효화
    rate-limit/          모든 isolate가 함께 세는 호출 제한(Durable Object)
    permission/          역할별 권한 표(policy.ts)와 가드
    storage/             R2 접근(이 폴더만 R2를 직접 만진다)
    uploads/             MCP 업로드(매직 바이트, SSRF 방어, 한도, 토큰)
    actions/, form-data/ Server Action 공통 실행기와 FormData 파서
    env.ts, env-core.ts  환경 변수 검증
  analytics/             방문 분석 트래커(클라이언트)와 공용 이벤트 타입
  server/analytics/      수집 API 처리(검증·보강·저장·정리)
  mcp/                   MCP 서버, 도구, 감사 로그, 동의 화면 로직
  site/                  공개 사이트 도메인 로직(순수 함수: 경로, 필터, 세션 로그, JSON-LD …)
  format/, i18n/         날짜·이름 포매터, 언어 유틸
  admin-i18n/            관리자 화면 사전(en/ko)
  contents/              공개 사이트 문구(두 언어)
  validations/           zod 입력 스키마
  seo/                   메타데이터, 사이트맵, 소셜 이미지
db/                      Drizzle 클라이언트와 스키마
drizzle/                 D1 마이그레이션(수정 금지, 새로 추가만). postgres-archive/는 옛 PostgreSQL 것
emails/                  React Email 템플릿
scripts/                 CI 검사, 배포, 성능 측정, 시드, 데이터 이전(migrate/)
tests/                   Vitest 단위·컴포넌트 테스트(tests/e2e는 Playwright 시나리오)
```

## 5. 이전 설계 기록

`docs/superpowers/`의 명세(specs)와 계획(plans)은 디자인 개편, 랜딩 연출, MCP 도입 당시의 결정 기록이다.
현재 코드와 다른 부분이 있을 수 있으므로 "왜 이렇게 만들었는지"를 볼 때만 참고하고, 현재 동작은 이 문서와
코드를 기준으로 한다.

- 디자인 시스템 "Inside the Brackets": `docs/superpowers/specs/2026-09-23-inside-the-brackets-redesign-design.md`
- 랜딩 스크롤 연출: `docs/superpowers/specs/2026-09-25-landing-motion-design.md`
- GYMS MCP: `docs/superpowers/specs/2026-09-27-gyms-mcp-design.md`
- 성능 측정 기록: `docs/performance/nextjs-16.3-performance.md`
