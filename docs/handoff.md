# 인수인계 메모

시스템 구조: [`architecture/overview.md`](./architecture/overview.md)
개발 환경: [`development.md`](./development.md)

## 1. 꼭 알아야 할 위험

| 위험                                  | 내용                                                                                                                                                            | 대응                                                                                                                                                                                                    |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Cloudflare 전환**                   | 운영은 Dokploy(Next.js 서버 + PostgreSQL + Redis)에서 Cloudflare(Workers + D1)로 옮긴다. 이 문서들은 옮긴 뒤를 기준으로 쓴다                                    | 순서, 승인이 필요한 단계, 되돌리기는 [`cloudflare-cutover.md`](./cloudflare-cutover.md). 전환이 끝나기 전에는 이 코드를 `main`에 머지하지 않습니다(Dokploy Auto Deploy가 `main`을 바로 운영에 올립니다) |
| **운영 마이그레이션은 따로 적용한다** | 빌드와 배포는 D1을 바꾸지 않습니다. 새 코드가 없는 컬럼을 읽지 않도록 배포 전에 `cf d1 migrations apply`로 적용합니다                                           | 자동 롤백이 없습니다. CI가 위험한 변경을 막고, 파괴적 변경은 `migration:destructive-ok`. 잘못되면 D1 Time Travel로 되돌립니다(그 뒤의 쓰기는 사라집니다)                                                |
| **매일 하던 DB 백업이 없어진다**      | Dokploy의 PostgreSQL 백업을 대신하는 자동 작업이 없습니다. D1 Time Travel은 30일까지이고 계정을 잃으면 함께 없어집니다                                          | 아래 "백업"                                                                                                                                                                                             |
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

## 3. 백업

Dokploy는 PostgreSQL을 하루에 한 번 `gdgoc-yonsei-backup` 버킷에 백업했다(30개 유지). **Cloudflare로 옮긴 뒤에는 이 백업이 새로 생기지 않는다.**
대신하는 것은 D1에 늘 켜져 있는 [Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/)이다.

| 상황                          | 되살릴 수 있나                                                                                                            |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| 잘못된 수정·삭제·마이그레이션 | 최근 30일(Workers Paid) 안의 원하는 시점으로 DB 전체를 되돌린다. 그 뒤의 쓰기는 사라진다. 표나 행 하나만 되돌릴 수는 없다 |
| 30일이 지나서 안 것           | 안 된다. 직접 내보낸 파일이 있어야 한다                                                                                   |
| 데이터베이스를 지웠다         | 7일 안에 `npx cf d1 undelete a21fb5b9-8fef-44dd-a120-e1651c6ada52`. 되살린 뒤에는 그 전 시점으로 Time Travel을 할 수 없다 |
| Cloudflare 계정을 잃었다      | 안 된다. Time Travel도 같은 계정 안에 있다                                                                                |
| R2의 이미지를 지웠다          | 안 된다. D1의 Time Travel은 R2를 되돌리지 않는다                                                                          |

되돌리는 명령은 [`cloudflare-cutover.md`](./cloudflare-cutover.md#되돌리기)에 있다.

### 직접 내보내기

```bash
umask 077                                       # 회원 정보와 토큰이 들어 있다. 나만 읽게 만든다
B="$HOME/gdgoc-d1-$(date +%Y%m%d)" && mkdir "$B"
npx wrangler d1 export gdgoc-yonsei-db --remote --no-data --output "$B/schema.sql"
npx wrangler d1 export gdgoc-yonsei-db --remote --no-schema --output "$B/data.sql"
for f in schema data; do
  npx wrangler r2 object put "gdgoc-yonsei-backup/d1/$(basename "$B")/$f.sql" --file "$B/$f.sql" --remote
done
rm -r "$B"
```

- 내보내는 동안 DB가 다른 요청을 받지 않으므로 방문이 적을 때 한다.
- 올리기 전에 버킷에 공개 도메인과 `r2.dev` 주소가 없는지 대시보드에서 확인한다. 공개 버킷, 저장소, 메신저에는 두지 않는다.
- 구조와 데이터를 나눠 내보낸다. 한 파일로 내보내면 표의 순서 때문에 다시 넣을 수 없다(로컬에서 확인).
- 되살릴 때는 **빈** D1에 `schema.sql`, `data.sql` 순서로 `wrangler d1 execute … --remote --file`로 넣는다. 로컬 D1에서는 앱의 모든 표가 같게 돌아왔다. 원격에서는 확인 전이다.
- 한 행의 문장이 100KB를 넘으면(한글 약 3만 3천 자) D1이 `statement too long`으로 거절해 `data.sql`이 들어가지 않는다. 그 행만 파일에서
  빼고 값을 나눠 넣어야 한다. 프로젝트 본문은 언어마다 10만 자까지 저장할 수 있어 생길 수 있는 일이다.

### 소유자가 정할 것

- [ ] 정기 내보내기를 만들지, 만든다면 얼마나 자주 하고 몇 개를 남길지. 지금은 자동 백업 작업이 없다.
- [ ] 계정을 잃는 경우에 대비해 Cloudflare 밖에도 사본을 둘지.

## 4. 주의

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
