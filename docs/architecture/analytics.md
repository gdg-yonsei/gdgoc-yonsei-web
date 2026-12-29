# 방문 분석

공개 사이트 방문 행동을 자체 수집해 `analytics_*` 테이블에 저장한다. 설계: `docs/superpowers/specs/2026-10-14-gyms-analytics-design.md`.

## 수집 흐름

1. `app/(home)/[lang]/layout.tsx`와 `app/global-not-found.tsx`가 `AnalyticsTracker`를 렌더링한다.
2. 트래커(`lib/analytics/tracker/*`)는 조회·참여 시간·스크롤·클릭·Web Vitals를 큐에 모아 `sendBeacon`으로 `POST /api/pulse`에 보낸다.
3. `lib/server/analytics/collect/handle-collect.ts`가 출처 → 크기(16KB, 넘으면 읽기를 멈춘다) → 스키마(배치 20개) → 봇 → 속도 제한 순으로 거른다. 거부해도 204다.
   - 속도 제한(`rate-limit.ts`, 모든 isolate가 함께 센다): 주소당 분당 120 이벤트(IPv6는 `/64` 대역으로 묶는다), 사이트 전체 분당 3,000·하루 300,000 이벤트.
   - 용량 상한(`capacity.ts`): 하루 약 200MB, DB 전체 5GB. 아래 "용량 상한" 참고.
   - 제한을 셀 수 없으면(Durable Object 장애) 이벤트를 버린다. 로그인 없이 쓰는 곳이라 한도 없이 열어 두지 않는다.
   - 저장은 isolate마다 동시에 4개까지만 돈다. 200개까지 기다리고 그 이상은 버린다.
   - 텍스트의 제어 문자는 공백으로 바꾼다. `mailto:`·`tel:` 클릭은 주소 없이 종류만 저장한다. User-Agent는 앞 512자만 본다.
4. `store.ts`가 로그인 여부를 먼저 확인한 뒤, 배치 하나로 세션 upsert → 조회 insert → 참여 시간(큰 값) → 이벤트 insert를 한다.
   배치 앞에서 읽은 세션과 순번이 그 사이에 바뀌었으면 배치 전체를 취소하고 다시 읽어 최대 5번 시도한다. 한 세션의 조회는 500개까지만 저장한다.
   세션 안의 순번은 유일하다(유니크 인덱스). 탭 두 개를 함께 써서 순번이 겹치면 그 세션의 마지막 순번 뒤로 옮긴다.
5. 매일 03:17(서울) Cron이 `lib/server/maintenance.ts`의 정리를 돌린다. 26개월 지난 세션 삭제(`retention.ts`)가 그중 하나다.

Web Vitals(LCP·INP·CLS·FCP·TTFB)는 `next/web-vitals`(약 3KB) 대신 `lib/analytics/tracker/web-vitals.ts`가 PerformanceObserver로 직접 잰다. 공개 사이트 홈 JS 예산(200,000B) 때문이다. 수집기 전체가 페이지당 약 3KB(gzip)다.

## 수집하지 않는 경우

GPC 신호, 처리방침의 거부 버튼(`localStorage.gyms_optout = '1'`), `navigator.webdriver`(Playwright·자동화 브라우저).
e2e에서 수집을 확인하려면 `tests/e2e/analytics-collection.spec.ts`처럼 `webdriver`를 덮어쓴다.

## 용량 상한

수집은 로그인 없이 받으므로 누구나 가짜 방문을 보낼 수 있다. D1은 10GB를 넘을 수 없고 다른 데이터도 같은 DB에 있으므로 상한을 둔다(`lib/server/analytics/collect/capacity.ts`).

| 상한                     | 닿으면                                                           |
| ------------------------ | ---------------------------------------------------------------- |
| 주소 하나당 하루 약 20MB | 24시간 창이 끝날 때까지 그 주소의 이벤트를 버린다(알리지 않는다) |
| 하루 약 200MB(어림값)    | 24시간 창이 끝날 때까지 이벤트를 버린다                          |
| DB 전체 5GB              | 크기가 줄 때까지 이벤트를 버린다. 크기는 10분에 한 번 다시 잰다  |

이벤트를 버리거나 5GB의 80%를 넘으면 서버 로그(`analytics.collect`)와 분석 화면 위쪽에 알린다. 5GB에 닿았으면 원인을 보고 지운다.

```sql
-- 조회가 몰린 날과 유입 경로를 찾는다.
SELECT date("startedAt" / 1000, 'unixepoch', '+9 hours'), "referrerHost", count(*) FROM analytics_sessions GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 20;
-- 가짜 세션을 지운다(조회·이벤트는 함께 지워진다). 조건은 위 결과에 맞춘다. 시각은 UTC 밀리초다.
DELETE FROM analytics_sessions WHERE "startedAt" >= unixepoch('2026-01-01', '-9 hours') * 1000 AND "startedAt" < … AND …;
```

운영 D1에는 `wrangler d1 execute gdgoc-yonsei-db --remote --command "…"`로 실행한다. 지운 뒤 D1이 알려 주는 크기가 바로 줄어드는지는
확인하지 않았다. 줄지 않으면 수집이 계속 멈춰 있으므로 `size_after`를 보고 판단한다.

실제 방문만으로 상한에 닿으면 `MAX_DAILY_BYTES`·`MAX_STORED_BYTES`를 D1의 상한(10GB) 안에서 올린다.

## 식별자

| 키         | 저장         | 의미                                         |
| ---------- | ------------ | -------------------------------------------- |
| `gyms_vid` | localStorage | 익명 방문자 ID(무작위 UUID)                  |
| `gyms_sid` | localStorage | 세션 ID, 마지막 활동 시각, 세션 안 조회 순번 |

마지막 활동 후 30분이 지나면 새 세션이다. 로그인한 GYMS 멤버의 세션은 `isInternal = true`로 저장된다.

## 테스트

분석 SQL은 `tests/helpers/d1-test-db.ts`가 띄우는 로컬 D1(Miniflare)에서 실제로 실행해 검증한다.

## 핵심 이벤트 추가

링크나 버튼에 `data-analytics="라벨"`을 붙이면 `cta` 이벤트로 집계된다. 라벨은 영문 snake_case로 짓는다(예: `join_instagram`).

## 대시보드

`/admin/analytics`(권한 `get analyticsPage`, 승인된 모든 역할). 탭: 개요·유입·참여·사용자·성능·검색·탐색.

- 필터는 URL 쿼리(`range`, `from`, `to`, `compare`, `channel`, `device`, `country`, `locale`, `visitor`, `group`, `path`, `internal`)에만 있다. `lib/analytics/filters.ts`.
- 기간은 서울 날짜 경계다(`lib/analytics/date-range.ts`). 저장된 시각은 UTC 밀리초이고 SQL은 9시간을 더해 서울 구간을 만든다(`queries/sql.ts`의 `seoulTime`).
- 세션 지표는 `aggregateSessions`(`lib/server/analytics/queries/sessions.ts`) 하나가 차원만 바꿔 만든다. 새 차원은 `SESSION_DIMENSIONS`와 `dimensionSql`에 추가한다.
- 지표 정의·임계값: `lib/analytics/metrics.ts`. 참여 세션 = 10초 이상 또는 2회 이상 조회 또는 CTA.
- 보고서 하나는 전체 20초까지다(`queries/sql.ts`). D1에는 문장마다 시간을 정하는 방법이 없어, 이미 보낸 문장은 D1의 상한(30초)까지 돌 수 있다. 넘으면 화면에 "기간을 줄여 보세요"가 뜬다. 자주 넘으면 일 단위 롤업 테이블을 추가한다.
- 분석 읽기는 isolate마다 동시에 3개까지만 돈다. 20개까지 기다리고 그 이상은 `RATE_LIMITED`("Analytics is busy")로 바로 끝난다. D1은 쿼리를 하나씩 실행하므로 로그인·관리자 화면이 밀리지 않게 하기 위해서다.
- CSV: `GET /api/admin/analytics/export?report=…`(`ANALYTICS_TABLE_REPORTS`). 실시간: `GET /api/admin/analytics/realtime`.
- 차트 색은 `app/admin.css`의 `--chart-*`(dataviz 스킬로 검증). 범주 색은 고정 순서, 8개를 넘으면 "Other"로 접는다.
- 개발 데이터: `pnpm db:seed`가 90일치 가상 방문을 넣는다(방문자 ID 접두사 `de5eed00`).

## Search Console

검색 탭과 MCP `search_console_report`·`seo_opportunities`는 Search Console API를 쓴다(`lib/server/analytics/search-console/*`).

### 연결 (LEAD, 한 번)

1. Google Cloud(구글 로그인 클라이언트가 있는 프로젝트)에서 **Search Console API**를 사용 설정한다.
2. 서비스 계정을 만들고 JSON 키를 내려받는다.
3. Search Console → 사이트 속성 → 설정 → **사용자 및 권한**에서 서비스 계정 이메일을 **제한됨** 권한으로 추가한다.
4. `wrangler secret put <이름> --name gdgoc-yonsei-web`으로 넣는다: `GSC_CLIENT_EMAIL`(키의 `client_email`), `GSC_PRIVATE_KEY`(키의 `private_key`, 한 줄로 넣어도 `\n`이 줄바꿈으로 바뀐다),
   `GSC_SITE_URL`(URL 접두어 속성이면 `https://gdgoc.yonsei.ac.kr/`, 도메인 속성이면 `sc-domain:gdgoc.yonsei.ac.kr`).
5. `cloudflare.config.ts`의 운영 `bindings.secret()` 목록에 세 이름을 더하고 다시 배포한다. 값을 넣기 전에 더하면 배포가 거절된다.

### 동작

- 서비스 계정 JWT(RS256)를 `node:crypto`로 서명해 읽기 전용 토큰을 받는다. 토큰은 isolate의 메모리에 1시간 보관한다.
- 응답은 6시간 재사용한다. 정해진 기간(7일·28일 등)의 요청은 `'use cache: remote'`에 두고(`cacheLife('searchConsole')`, 태그 `search-console`),
  경로나 직접 고른 날짜가 든 요청은 isolate의 메모리에 최근 50개만 둔다. 공유 저장소에는 공개 페이지의 캐시도 있어, 적는 대로 항목이 늘면 안 된다.
  오류는 캐시되지 않는다.
- 종료일은 서울 기준 어제로 자르고 `dataState: 'all'`로 받는다. 화면에 기준일을 표시한다.
- 우리 필터 중 기기·페이지 경로만 Search Console 요청에 반영된다.
- 사용자당 분당 30회까지 읽는다(검색 탭 한 번이 2회). 넘으면 `RATE_LIMITED`다. 필터를 바꿀 때마다 캐시 키가 달라져 API를 새로 부르기 때문이다.
- 개선 기회 기준은 `lib/analytics/seo.ts`에 있다(노출 50 이상·일반 클릭률의 절반 미만 / 8~20위·노출 20 이상 / 자연 검색 세션 5 이상·참여율 50% 미만).

### 오류

| 증상                           | 원인                                                     |
| ------------------------------ | -------------------------------------------------------- |
| "Search Console denied access" | 서비스 계정 이메일이 속성 사용자에 없다(3단계)           |
| "rejected the request"         | `GSC_SITE_URL` 형식이 속성 종류와 다르거나 키가 잘못됐다 |
| "quota is used up"             | API 할당량 초과. 캐시가 차면 줄어든다                    |
