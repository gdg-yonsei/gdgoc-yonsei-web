# 캐시 아키텍처

## 목표

- 공개 `/ko`, `/en` 페이지를 명시적이고 검토 가능한 캐시 규칙으로 빠르게 유지한다.
- 관리자가 쓴 내용은 바로 보이게 한다(read-your-own-writes).
- 관리자 조회는 정확성과 권한 안전을 위해 캐시하지 않는다.
- 모든 isolate가 같은 캐시를 본다(Workers Response Store).

## Next.js 16 캐시 모델

[`next.config.ts`](../../next.config.ts)에서 `cacheComponents: true`를 쓴다.

- 공개 조회 모델은 `'use cache: remote'`로 Cache Components를 쓴다.
- `cacheLife` 프로필은 [`policy.ts`](../../lib/server/cache/policy.ts)에 한 번만 정의하고 `next.config.ts`가 등록한다.
- `cacheTag` 사용은 [`index.ts`](../../lib/server/cache/index.ts)의 `cacheQuery`/`tagQuery` 뒤로 모은다.
- 관리자 쓰기 직후 즉시 반영에는 `updateTag`를 쓴다.
  `updateTag`는 Server Action 안에서만 동작한다. MCP 라우트는 서비스를 `runWithRouteHandlerInvalidation` 안에서
  실행하고, 그 안에서는 `updateCacheTags`가 `revalidateTag(tag, { expire: 0 })`로 바뀐다
  ([`invalidation-context.ts`](../../lib/server/cache/invalidation-context.ts)).
- 넓은 범위의 백그라운드 재검증에는 `revalidateTag(..., 'max')`를 쓴다.
- `revalidatePath`는 언어별 공개 경로와 `sitemap.xml`을 보충할 때만 쓴다.

## 태그 이름

태그 빌더는 [`tags.ts`](../../lib/server/cache/tags.ts)에 있다.

- 언어는 항상 마지막 세그먼트: `<resource>[:scope][:id]:<locale>`
- 목록 태그는 고정 범위: `project:list:ko`
- 상세 태그는 고정 식별자: `project:item:<projectId>:en`. 모든 상세에 공용 태그 `project:items:en`도 붙는다
- 기수 태그는 기수 이름 포함: `session:generation:25-26:ko`
- 두 언어를 함께 담는 공개 조회 모델은 언어와 무관한 캐시 키 하나를 쓰고, 기존 언어별 무효화 계약을 지키기 위해
  두 언어 태그를 모두 붙인다.

주요 태그:

- `home:<locale>`
- `generation:list:<locale>`, `generation:latest:<locale>`
- `member:list:<locale>`, `member:generation:<generation>:<locale>`, `member:item:<memberId>:<locale>`
- `project:list:<locale>`, `project:generation:<generation>:<locale>`, `project:item:<projectId>:<locale>`, `project:items:<locale>`
- `session:list:<locale>`, `session:generation:<generation>:<locale>`, `session:item:<sessionId>:<locale>`, `session:items:<locale>`
- `sitemap:<locale>`

## 수명(TTL) 정책

값은 [`policy.ts`](../../lib/server/cache/policy.ts)에 한 번만 정의한다.

| 프로필            | stale | revalidate | expire |
| ----------------- | ----- | ---------- | ------ |
| `home`            | 15분  | 1시간      | 1일    |
| `generationIndex` | 1시간 | 6시간      | 7일    |
| `memberDirectory` | 1시간 | 6시간      | 7일    |
| `projectList`     | 1시간 | 6시간      | 7일    |
| `projectDetail`   | 6시간 | 1일        | 30일   |
| `sessionList`     | 15분  | 1시간      | 2시간  |
| `sessionDetail`   | 15분  | 1시간      | 2시간  |
| `sitemap`         | 1시간 | 6시간      | 7일    |
| `searchConsole`   | 1시간 | 6시간      | 1일    |

`searchConsole`은 관리자 분석 검색 탭과 MCP가 쓰는 Search Console 응답 캐시다(태그 `search-console`). 공개 캐시 무효화 대상이 아니다.

세션 조회는 캐시 키에 **한 시간 단위 공개 기준 버킷**을 넣는다. 시간이 지나 공개되는 세션이 한 시간보다 오래
숨어 있지 않게 하기 위해서다. 지난 버킷은 다시 쓰이지 않으므로 세션 항목은 7일이 아니라 2시간 뒤 만료된다.

## 공개 조회 규칙

공개 조회는 [`lib/server/queries/public`](../../lib/server/queries/public)에 있다.

- 조회 모듈이 DB 읽기와 캐시 지시어를 함께 소유한다.
- 캐시 범위 안에서는 `cookies()`, `headers()`, 세션 API를 부르지 않는다. 필요한 값은 함수 인자로 받는다.
- 라우트와 컴포넌트는 캐시된 조회 함수를 조합할 뿐, 직접 DB를 읽지 않는다.
- 결과가 두 언어를 모두 담고 언어와 무관할 때만 캐시 키에서 언어를 뺀다. 언어별 렌더링 결과는 공유 캐시 밖에 둔다.
- 한 렌더링 안의 메타데이터·페이지 중복 호출은 React `cache()`가 없애고, 요청·인스턴스 간 공유는 remote 캐시가 맡는다.
- 공격자가 URL로 캐시 키를 무한히 늘리지 못하게, 없는 기수·id의 URL은 `proxy.ts`가 DB로 확인해 막는다.
  - 형식이 틀린 UUID는 캐시 함수에 들어가기 전에 거부하고, id는 소문자로 맞춘다. 대소문자만 다른 id가 따로 캐시 키·태그를 만들지 않는다.
  - 캐시된 목록(`getProjectShowcase()` 등)으로 id를 거르지 않는다. 목록은 캐시된 값이 남아 있을 수 있어 방금 만든 글이 404가 된다.
  - 기수 페이지는 기수 목록에 그 기수가 없을 때만 DB를 직접 읽어 다시 찾는다(`findGeneration`).
  - 세션 상세는 캐시된 공개 기준 시각에 비공개일 때만 요청 시점의 시각으로 다시 확인한다. 배포 뒤에 끝난 세션이 첫 요청에서 404가 되지 않게 한다.
- `proxy.ts`는 기수 세그먼트가 있는 모든 공개 URL(`/<언어>/member|project|session/<기수>/…`, 소셜 이미지 URL 포함)에서
  최소한의 존재 확인 쿼리를 한다(상세는 기본 키 조회). 요청 헤더·메서드와 무관하게 확인하므로 RSC·프리페치 요청도 같다.
  없는 URL은 라우트에 닿기 전에 404로 끝나 페이지·이미지 응답 캐시에 항목이 생기지 않는다.
  대문자가 섞인 id는 소문자 URL로 308 리다이렉트한다.
- `/api`, `/auth`, `/fonts`, `/.well-known`, `/_next` 아래에서 공개 페이지 이름(`member`, `calendar` …)으로 시작하는 경로는
  proxy가 404로 답한다. 막지 않으면 `[lang]`이 접두사를 언어로 받아 공개 페이지를 그리고 캐시에 남긴다.
  그래서 이 이름으로 시작하는 API·인증 경로는 만들지 않는다.
- 세션·프로젝트 소셜 이미지는 항목이 없거나 기수가 맞지 않으면 404다. 기본 카드를 그리지 않고, 카드의 글자는 DB 값만 쓴다.
- 관리자 상세 화면(`/admin/<리소스>/<id>`)도 승인된 사용자의 HTML 직접 요청이면 proxy가 세션 토큰과 항목 존재를 확인하고,
  없으면 전역 404로 rewrite해 상태 코드 404를 돌려준다(`lib/server/admin-route-exists.ts`).
  Cache Components 스트리밍에서도 진짜 HTTP 404를 돌려주기 위해서다. 관리자 상세는 `Accept: text/x-component`를 보낸
  요청을 건너뛰고, 페이지도 렌더링 전에 따로 검증한다.
- 세션·프로젝트 페이지는 두 개의 공용 조회 모델을 쓴다.
  - `getSessionArchive(bucket)`: 공개된 모든 세션
  - `getProjectShowcase()`: 태그·참가자를 포함한 모든 프로젝트

  허브, 기수 페이지, 사이트맵, 홈 카운터가 모두 이 둘에서 파생된다.

- 기수 페이지도 이 공용 항목을 읽으므로, 각 조회 모델은 쿼리 뒤에 `tagQuery()`로 `generation:list:*`와 결과에
  나온 기수마다 `session|project:generation:<name>:*` 태그를 붙인다. 그래서 `invalidation.ts`의 즉시 무효화가
  기수 페이지까지 갱신한다.

## 관리자 규칙

관리자 조회는 캐시하지 않는다.

- 관리자 조회(`lib/server/fetcher/admin`)에는 캐시 지시어가 없다. 인증 레이아웃이 요청 시점 API를 쓰므로 모든 관리자
  요청이 최신 데이터를 읽는다.
- 개인화되거나 권한에 민감한 관리자 API는 `privateJson(...)`으로 private `Cache-Control`을 붙여 응답한다.

관리자 쓰기는 [`invalidation.ts`](../../lib/server/cache/invalidation.ts)로 무효화한다.

- `invalidateGenerationPublicCache`. 기수를 지우면 DB가 그 기수의 프로젝트를 함께 지우고 세션의 파트를 비운다.
  상세 항목에는 기수 태그가 없으므로 삭제 전에 읽은 프로젝트·세션 id의 태그(`*:item:<id>:*`)도 즉시 만료하고,
  프로젝트를 하나씩 지울 때처럼 R2 이미지를 정리한다.
- `invalidatePartPublicCache`
- `invalidateMemberPublicCache`. 프로젝트 상세 항목에 참여자의 이름·사진·GitHub id가 들어 있으므로 프로젝트 상세
  공용 태그(`project:items:*`)도 즉시 만료한다.
- `invalidateProjectPublicCache`
- `invalidateSessionPublicCache`
- `invalidateAllPublicCache` (사이드바의 새로고침 버튼, CORE·LEAD). 목록 캐시(홈, 허브(세션·프로젝트·멤버·캘린더), 기수 목록, 사이트맵)는
  즉시(`updateTag`) 지운다. 세션·프로젝트 상세는 공용 태그(`*:items:*`)를 `revalidateTag(..., 'max')`로 오래된 것으로
  표시한다. id를 읽을 필요가 없고 상세 페이지를 한꺼번에 다시 만들지도 않는다. 대신 누른 뒤 첫 방문은 이전 내용을 받으며
  백그라운드에서 새로 만들고, 그다음 방문부터 새 내용이 보인다.

쓰기의 기본 순서:

1. DB를 고친다(필요하면 트랜잭션).
2. 직접 영향받는 조회 모델은 무효화 헬퍼로 `updateTag`.
3. 넓게 의존하는 화면은 `revalidateTag(..., 'max')`.
4. 라우트 HTML을 바로 갱신해야 할 때만 언어별 경로를 재검증.
5. 관련 관리자 화면으로 redirect해 바로 최신 데이터를 그린다.

## 라우트 핸들러

GET 라우트 핸들러는 기본적으로 캐시되지 않는다.

- 개인화·관리자 핸들러는 캐시하지 않는다.
- 공개 캐시는 라우트 핸들러의 암묵적 동작이 아니라 조회 계층에서 처리한다.

## 저장소

[`vite.config.ts`](../../vite.config.ts)의 `responseStoreAdapter`와 [`cloudflare.config.ts`](../../cloudflare.config.ts)가 Workers Response Store를
연결한다. 페이지 응답과 `'use cache: remote'` 데이터가 모두 여기에 있다.

| 층                               | 담는 것                             | 언제 쓰나                                                                                             |
| -------------------------------- | ----------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Workers Cache                    | 방문자 가까이에 둔 응답             | 있으면 여기서 끝난다                                                                                  |
| R2 `gdgoc-yonsei-response-store` | 응답 본문과 수명                    | Workers Cache에 없을 때                                                                               |
| `CacheMetadata` Durable Object   | 태그, 개정 번호, 지울 목록(표 하나) | 저장, 무효화, 오래된 항목의 재생성, 페이지를 새로 그리며 `use cache` 데이터를 읽을 때(경로 태그 확인) |

알아 둘 한계:

- **배포할 때마다 캐시가 빈다.** 항목은 Worker 버전마다 따로다. 이전 버전의 R2 객체는 저절로 지워지지 않고
  `runtime-cache/<버전 id>/` 아래에 남는다. 되돌릴 일이 없는 버전의 것은 지워도 된다.
- **Workers Cache를 지우는 요청은 계정 전체에서 1분에 5번, 한꺼번에 25번까지다.** 같은 계정의 다른 Worker도 함께 센다.
  - 관리자 저장 한 번에 3번 쓴다(공개 페이지가 모두 캐시된 상태에서 세션을 만들 때 로컬에서 잰 값. 캐시 항목 36개를 지웠다). 태그와
    경로마다 저장소를 따로 부르고, 앞선 호출이 지우지 않은 항목이 있는 호출만 요청을 보낸다. 세션 저장이 부르는 태그와 경로는 20개라
    이보다 많아질 수는 있어도 20번을 넘지 않는다.
  - 짧은 사이에 여덟 번 넘게 저장하면 거절될 수 있고, 저장소가 1분쯤마다 다시 보낸다. 그동안 방문자는 이전 내용을 볼 수 있다. 관리자
    화면은 캐시를 쓰지 않으므로 늘 저장한 값을 보인다.
- `purgeBatchWindow`로 요청을 모으지 않는다. 모든 저장이 그 시간만큼 늦게 보이게 된다.
- **관리자 저장은 저장소가 다 지울 때까지 기다린 뒤 답한다.** 그래서 다음 첫 방문부터 새 내용이 보인다. 2026-12-25에 실제 Cloudflare
  미리보기에서 프로젝트 수정 세 번을 재니 0.67초, 0.95초, 2.02초였고 그중 저장소가 0.4~0.6초였다. 2.02초는 배포 뒤 첫 저장이고 새
  이미지가 있었다.
  - 태그와 경로마다 따로 부르는 18번을 한두 번으로 묶어도 빨라지지 않는다. 18번은 함께 출발해 메타데이터 확인을 30~60ms 안에 모두
    마친다. 저장소 시간은 세 번 모두 `invalidate` 하나가 정했다. R2 객체를 읽고 다시 쓰는 데 0.24~0.53초, Workers Cache에 알리는 데
    0.02~0.15초가 들고, 묶어도 그대로 남는 일이다. 그래서 묶는 코드를 두지 않았다.
- 저장소 호출이 끝내 실패하면(R2나 Durable Object 오류) 값은 DB에 저장됐는데도 관리자에게 500 오류 화면이 나온다. 만들기 화면에서 다시
  제출하면 같은 항목이 두 개가 되므로 목록을 먼저 확인한다. Workers Cache가 지우는 요청을 거절한 것은 실패로 치지 않는다.
- 끝난 세션이 한 시간쯤 더 예정된 세션으로 보일 수 있다. 끝나는 시각에 페이지를 지우지 않고 캐시된 페이지를 그대로 주기 때문이다.
- 로컬 workerd에는 Workers Cache가 없다. e2e는 R2와 Durable Object까지만 확인한다.

## Next.js 서버와 다른 점

- 연결이 끊긴 동안 링크를 누르면 브라우저의 오류 화면이 나온다. Next.js의 `experimental.useOffline`은 다시 연결될 때까지 기다렸지만
  vinext에는 없다. 따로 만들지 않았다.

## 환경 변수 검증

서버 환경 변수는 [`env-core.ts`](../../lib/server/env-core.ts)의 기능별 함수(`getAuthEnv()`, `getR2ClientEnv()` …)로 읽는다. 앱 코드는 `server-only`가 붙은 [`env.ts`](../../lib/server/env.ts)를 통해 쓴다.

- 기능별 함수는 그 기능에 필요한 값만 검사한다. 그래서 R2 설정이 없어도 공개 페이지는 뜬다.
- 필요한 값이 없으면 처음 쓰는 시점에 어떤 변수가 빠졌는지 알려 주며 실패한다.

## 검증

- 태그 빌더와 무효화 헬퍼 단위 테스트
- 생성·수정·삭제 뒤 태그 무효화를 확인하는 관리자 액션 테스트
- 관리자 수정 흐름과 공개 캐시 무효화를 확인하는 Playwright 시나리오
