# 인수인계 메모

시스템 구조: [`architecture/overview.md`](./architecture/overview.md)
개발 환경: [`development.md`](./development.md)

## 1. 꼭 알아야 할 위험

| 위험                                  | 내용                                                                                                                                                            | 대응                                                                                                                                                                                                    |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Cloudflare 전환**                   | 운영은 Dokploy(Next.js 서버 + PostgreSQL + Redis)에서 Cloudflare(Workers + D1)로 옮긴다. 이 문서들은 옮긴 뒤를 기준으로 쓴다                                    | 순서, 승인이 필요한 단계, 되돌리기는 [`cloudflare-cutover.md`](./cloudflare-cutover.md). 전환이 끝나기 전에는 이 코드를 `main`에 머지하지 않습니다(Dokploy Auto Deploy가 `main`을 바로 운영에 올립니다) |
| **운영 마이그레이션은 따로 적용한다** | 빌드와 배포는 D1을 바꾸지 않습니다. 새 코드가 없는 컬럼을 읽지 않도록 배포 전에 `cf d1 migrations apply`로 적용합니다                                           | 자동 롤백이 없습니다. CI가 위험한 변경을 막고, 파괴적 변경은 `migration:destructive-ok`. 잘못되면 D1 Time Travel로 되돌립니다(그 뒤의 쓰기는 사라집니다)                                                |
| **e2e·시드는 DB를 지운다**            | 2026-09-25에 e2e 초기화가 운영 DB를 비운 사고가 있었습니다.                                                                                                     | 이제 `scripts/lib/local-d1.ts`가 이 컴퓨터의 D1 파일만 엽니다. 원격 주소를 받게 고치지 않습니다.                                                                                                        |
| **세션 시각 저장 규칙**               | 세션 `startAt`/`endAt`은 서울 시각을 UTC 라벨로 저장한다(`19:00Z` = 서울 19시). `createdAt` 등은 실제 시각                                                      | 비교는 `sessionWallClockNow()`, 표시는 `timeZone: 'UTC'`. `lib/format/datetime.ts` 헤더 참고                                                                                                            |
| **이미지 도메인 하드코딩**            | `lib/image-url.ts`의 `REMOTE_IMAGE_SOURCES`와 `lib/server/services/admin/images/maintenance.ts`의 `PRODUCTION_IMAGE_HOST`에 이미지 도메인이 직접 적혀 있습니다. | 도메인을 바꾸면 환경 변수와 함께 고쳐야합니다.                                                                                                                                                          |

## 2. 검증 상태

Cloudflare로 옮긴 코드의 검증 상태와 첫 배포에서 확인할 것은 [`cloudflare-cutover.md`](./cloudflare-cutover.md)에 있다.

아래는 옮기기 전의 기록이다. 2026-10-03, `chore/handoff-follow-ups` 브랜치 기준(로컬 일회용 Postgres 17).

- `pnpm test:types`, `pnpm lint --max-warnings=0`(type-aware 규칙 포함), `pnpm test`(869개) 통과.
- `pnpm test:e2e:prod`: 128개 중 127개 통과. 실패한 `home-motion.spec.ts`의 "UI/UX curve" 호버 테스트는 간헐적으로
  실패하는 기존 문제다. 같은 테스트를 `main` 빌드에 5번 돌려 1번 실패했고, 이 브랜치에서는 5번 중 2번 실패했다. CI는 재시도 2회로 통과한다.
- 브라우저로 공개 사이트(홈, 세션 로그, 404)와 관리자 화면(대시보드, 세션·파트·프로젝트 생성·수정, 멤버 선택기, 기수 범위,
  MCP 연결 관리)을 확인했다. 컴파일된 CSS는 분리 전과 선택자를 비교했다.

## 3. 주의

- 일부 GPU 드라이버가 ASCII가 아닌 셰이더 소스를 거부할 수 있기 때문에 **GLSL 셰이더 주석은 영어**로 남겨두었습니다.
- **`app/pretendard.css`는 외부 배포본 그대로** 유지(Prettier 제외, 라이선스 고지 유지).
- **MCP 동의 화면은 영어**로 작성하였습니다.

## 6. 운영 계정·외부 서비스

| 서비스                | 용도                                | 확인할 곳                                                                                                                                                    |
| --------------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Cloudflare Workers·D1 | 운영 배포, 데이터베이스             | Worker `gdgoc-yonsei-web`, D1 `gdgoc-yonsei-db`(`db/d1-database.ts`), 존 `moveto.kr`의 커스텀 호스트네임. [`architecture/ci-cd.md`](./architecture/ci-cd.md) |
| GitHub                | 저장소, Actions, OAuth 앱           | Settings → Environments `production`                                                                                                                         |
| Google Cloud          | Google OAuth 클라이언트             | 승인된 리디렉션 URI                                                                                                                                          |
| Cloudflare R2         | 이미지 버킷, 이미지 도메인          | 버킷 CORS, 공개 도메인                                                                                                                                       |
| Resend                | 메일 발송                           | 발신 도메인 인증                                                                                                                                             |
| 방문 분석             | 공개 사이트 통계                    | 자체 수집(`analytics_*` 테이블). GA4는 2026-10에 제거했고 과거 데이터는 gdgoc yonsei 구글 계정의 Google Analytics 화면에서 본다                              |
| Search Console        | 검색어·노출·순위(GYMS 분석 검색 탭) | gdgoc yonsei 구글 계정. 서비스 계정 연결 방법은 [`architecture/analytics.md`](./architecture/analytics.md)                                                   |

비밀값과 계정 권한은 저장소에 없습니다. 이전 관리자에게서 직접 넘겨 받아야 합니다.
