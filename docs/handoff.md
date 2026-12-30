# 인수인계 메모

시스템 구조: [`architecture/overview.md`](./architecture/overview.md)
개발 환경: [`development.md`](./development.md)

## 1. 꼭 알아야 할 위험

| 위험                                  | 내용                                                                                                                                                             | 대응                                                                                                                                                     |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Cloudflare 전환**                   | 2026-12-30에 운영을 Dokploy(Next.js 서버 + PostgreSQL + Redis)에서 Cloudflare(Workers + D1)로 옮겼습니다. D1 `gdgoc-yonsei-db`가 진짜 데이터입니다               | **이 D1을 비우거나 옛 데이터를 다시 넣지 않습니다.** 옮긴 기록, 남은 일, 되돌리기는 [`cloudflare-cutover.md`](./cloudflare-cutover.md)                   |
| **운영 마이그레이션은 따로 적용한다** | 빌드와 배포는 D1을 바꾸지 않습니다. 새 코드가 없는 컬럼을 읽지 않도록 배포 전에 `cf d1 migrations apply`로 적용합니다                                            | 자동 롤백이 없습니다. CI가 위험한 변경을 막고, 파괴적 변경은 `migration:destructive-ok`. 잘못되면 D1 Time Travel로 되돌립니다(그 뒤의 쓰기는 사라집니다) |
| **DB 백업이 Cloudflare 안에만 있다**  | 매일 D1을 파일로 백업하지만 같은 계정의 버킷에 둡니다. 계정을 잃으면 D1, Time Travel, 백업이 함께 없어집니다. Dokploy가 매일 만드는 백업은 멈춘 옛 DB의 것입니다 | 아래 "백업"                                                                                                                                              |
| **e2e·시드는 DB를 지운다**            | 2026-09-25에 e2e 초기화가 운영 DB를 비운 사고가 있었습니다.                                                                                                      | 이제 `scripts/lib/local-d1.ts`가 이 컴퓨터의 D1 파일만 엽니다. 원격 주소를 받게 고치지 않습니다.                                                         |
| **세션 시각 저장 규칙**               | 세션 `startAt`/`endAt`은 서울 시각을 UTC 라벨로 저장한다(`19:00Z` = 서울 19시). `createdAt` 등은 실제 시각                                                       | 비교는 `sessionWallClockNow()`, 표시는 `timeZone: 'UTC'`. `lib/format/datetime.ts` 헤더 참고                                                             |
| **이미지 도메인 하드코딩**            | `lib/image-url.ts`의 `REMOTE_IMAGE_SOURCES`와 `lib/server/services/admin/images/maintenance.ts`의 `PRODUCTION_IMAGE_HOST`에 이미지 도메인이 직접 적혀 있습니다.  | 도메인을 바꾸면 환경 변수와 함께 고쳐야합니다.                                                                                                           |

## 2. 검증 상태

Cloudflare로 옮긴 뒤 아직 확인하지 않은 것은 [`cloudflare-cutover.md`](./cloudflare-cutover.md#남은-일)에 있다.

아래는 옮기기 전의 기록이다. 2026-10-03, `chore/handoff-follow-ups` 브랜치 기준(로컬 일회용 Postgres 17).

- `pnpm test:types`, `pnpm lint --max-warnings=0`(type-aware 규칙 포함), `pnpm test`(869개) 통과.
- `pnpm test:e2e:prod`: 128개 중 127개 통과. 실패한 `home-motion.spec.ts`의 "UI/UX curve" 호버 테스트는 간헐적으로
  실패하는 기존 문제다. 같은 테스트를 `main` 빌드에 5번 돌려 1번 실패했고, 이 브랜치에서는 5번 중 2번 실패했다. CI는 재시도 2회로 통과한다.
- 브라우저로 공개 사이트(홈, 세션 로그, 404)와 관리자 화면(대시보드, 세션·파트·프로젝트 생성·수정, 멤버 선택기, 기수 범위,
  MCP 연결 관리)을 확인했다. 컴파일된 CSS는 분리 전과 선택자를 비교했다.

## 3. 백업

운영 데이터는 두 가지로 지킨다.

- **[Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/):** D1에 늘 켜져 있다. 최근 30일 안의 원하는 시점으로 DB 전체를 되돌린다.
- **매일 백업:** 03:17(서울)에 Cron이 D1 전체를 SQL 파일로 만들어 비공개 버킷 `gdgoc-yonsei-db-backup`에 `YYYY-MM-DD.sql.gz`로 넣는다(`lib/server/backup.ts`).
  개인정보처리방침이 백업을 최대 90일 둔다고 약속한다. 지우는 것은 코드가 아니라 버킷의 만료 규칙(89일, 만료되면 24시간 안에 지워진다)이 하므로 Worker가 멈춰도 지켜진다.
  백업이 89일 넘게 멈춰 있으면 남는 파일이 없다.

| 상황                          | 되살리는 방법                                                                                                                  |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| 잘못된 수정·삭제·마이그레이션 | 30일 안이면 Time Travel로 DB 전체를 되돌린다. 그 뒤의 쓰기는 사라진다. 표나 행 몇 개만 필요하면 백업 파일에서 찾아 다시 넣는다 |
| 30일이 지나서 안 것           | 백업 파일로 되살린다(90일 안)                                                                                                  |
| 데이터베이스를 지웠다         | 7일 안에 `npx cf d1 undelete a21fb5b9-8fef-44dd-a120-e1651c6ada52`. 그 뒤에는 백업 파일로 되살린다                             |
| Cloudflare 계정을 잃었다      | 안 된다. 백업도 같은 계정 안에 있다                                                                                            |
| R2의 이미지를 지웠다          | 안 된다. Time Travel과 백업에는 이미지가 없다                                                                                  |

Time Travel로 되돌리는 명령은 [`cloudflare-cutover.md`](./cloudflare-cutover.md#되돌리기)에 있다.

### 백업 파일로 되살리기

**운영 D1에 바로 넣지 않는다.** 빈 D1을 새로 만들어 넣고, 내용을 본 뒤에 필요한 것을 옮긴다.

```bash
umask 077                                       # 회원 정보와 토큰이 들어 있다. 나만 읽게 만든다
D=2026-12-31                                    # 되살릴 날짜
npx wrangler r2 object get "gdgoc-yonsei-db-backup/$D.sql.gz" --remote --file "$D.sql.gz" && gunzip "$D.sql.gz"
npx wrangler d1 create gdgoc-yonsei-db-restored --location apac
npx wrangler d1 execute gdgoc-yonsei-db-restored --remote --file "$D.sql"
rm "$D.sql"
```

- 사이트가 되살린 DB를 쓰게 하려면 `db/d1-database.ts`의 이름과 ID를 바꿔 배포한다.
- 다 쓴 `gdgoc-yonsei-db-restored`는 직접 지운다. 되살린 DB를 사이트에 쓰면 백업한 뒤에 탈퇴한 회원도 돌아오므로 다시 지운다.
- 파일에는 회원 정보, 로그인 세션, 연결 토큰이 들어 있다. 버킷에 공개 도메인이나 `r2.dev` 주소를 붙이지 않고, 파일을 저장소나 메신저에 두지 않는다.
- 2026-12-30에 확인했다. 운영 DB의 백업을 SQLite에 되살렸을 때와, 시험 배포의 Cron이 만든 백업을 위 명령으로 새 D1에 되살렸을 때 모든 표의 모든 행이 같았다.

### 백업이 되고 있는지 보기

실패해도 사이트에는 보이지 않는다. 가끔 가장 새 파일의 날짜를 본다.

```bash
npx cf r2 objects list --bucket-name gdgoc-yonsei-db-backup | grep '"key"' | tail -3
```

없는 날이 있으면 Worker 로그에서 `maintenance.backup`을 찾는다.

### 소유자가 정한 것 (2026-12-30)

- 백업은 Cloudflare에만 둔다. 계정을 잃으면 백업도 함께 잃는다.
- 백업은 최대 90일 두고, 이를 개인정보처리방침(`app/(home)/[lang]/privacy-policy/page.tsx`)에 적는다. 기간은 방침과 두 백업 버킷의 만료 규칙을 함께 바꾼다.

```bash
npx wrangler r2 bucket lifecycle list gdgoc-yonsei-db-backup
npx wrangler r2 bucket lifecycle add gdgoc-yonsei-db-backup expire-backups --expire-days 89
```

방침에 적은 저장 국가는 2026-12-30에 확인했다. 운영 D1은 오사카(KIX)에서 응답했고, R2 버킷은 모두 `APAC`이다. APAC 안의 어느 나라인지는 Cloudflare가 정한다.

## 4. 주의

- 일부 GPU 드라이버가 ASCII가 아닌 셰이더 소스를 거부할 수 있기 때문에 **GLSL 셰이더 주석은 영어**로 남겨두었습니다.
- **`app/pretendard.css`는 외부 배포본 그대로** 유지(Prettier 제외, 라이선스 고지 유지).
- **MCP 동의 화면은 영어**로 작성하였습니다.

## 6. 운영 계정·외부 서비스

| 서비스                   | 용도                                | 확인할 곳                                                                                                                                                    |
| ------------------------ | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Cloudflare Workers·D1    | 운영 배포, 데이터베이스             | Worker `gdgoc-yonsei-web`, D1 `gdgoc-yonsei-db`(`db/d1-database.ts`), 존 `moveto.kr`의 커스텀 호스트네임. [`architecture/ci-cd.md`](./architecture/ci-cd.md) |
| GitHub                   | 저장소, Actions, OAuth 앱           | Settings → Environments `production`                                                                                                                         |
| Google Cloud             | Google OAuth 클라이언트             | 승인된 리디렉션 URI                                                                                                                                          |
| Cloudflare R2            | 이미지 버킷, 이미지 도메인          | 버킷 CORS, 공개 도메인                                                                                                                                       |
| Cloudflare Email Service | 메일 발송                           | 발신 도메인 `moveto.kr`. 전달 기록과 하루 한도는 Cloudflare 대시보드의 Email Sending과 계정 설정의 Limits에서 본다                                           |
| 방문 분석                | 공개 사이트 통계                    | 자체 수집(`analytics_*` 테이블). GA4는 2026-10에 제거했고 과거 데이터는 gdgoc yonsei 구글 계정의 Google Analytics 화면에서 본다                              |
| Search Console           | 검색어·노출·순위(GYMS 분석 검색 탭) | gdgoc yonsei 구글 계정. 서비스 계정 연결 방법은 [`architecture/analytics.md`](./architecture/analytics.md)                                                   |

비밀값과 계정 권한은 저장소에 없습니다. 이전 관리자에게서 직접 넘겨 받아야 합니다.
