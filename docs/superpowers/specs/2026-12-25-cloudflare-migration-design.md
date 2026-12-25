# Cloudflare 전체 이전 설계

작성: 2026-12-25 · 브랜치 `feat/cloudflare-migration` · 기준 커밋 `f801ccdb`

## 목표 (사용자 요청)

- Dokploy(Oracle 서버)의 웹·DB·캐시를 모두 Cloudflare로 옮긴다. 앱은 vinext + Workers, DB는 PostgreSQL → D1.
- `gdgoc.yonsei.ac.kr`은 Cloudflare for SaaS로 연결한다. 학교 DNS에는 CNAME·TXT·A만 넣을 수 있다.
- 지금 있는 모든 기능이 그대로 동작하는지 검증한다.

하지 않는 것: 기능 추가, 화면 변경, R2 버킷·이미지 도메인 변경(이미 Cloudflare에 있다).

## 확인한 현재 상태 (2026-12-25)

- 단위 테스트 1,959개 통과, 1개 건너뜀. `tsc` 오류 1건은 `next typegen`을 다시 돌리지 않은 낡은 라우트 타입이다.
- 학교 DNS: `gdgoc.yonsei.ac.kr A 129.154.50.184`. CAA·MX·TXT 없음.
- Cloudflare 계정: Workers Paid. 존 `moveto.kr`(Free)에 SSL for SaaS가 켜져 있다.
- 같은 존에서 `yonyoung.yonsei.ac.kr`이 커스텀 호스트네임(TXT 인증)과 Worker 라우트로 운영 중이다.
  폴백 오리진 `yonyoung.moveto.kr`은 그 사이트의 것이므로 **바꾸지 않는다**.
- 운영 버킷 `gdgoc-yonsei`, 공개 도메인 `image.gdgyonsei.moveto.kr`. CORS는 `https://gdgoc.yonsei.ac.kr`만 허용.
- Postgres 백업은 버킷 `gdgoc-yonsei-backup`에 있다.

## 접근 방법

1. **한 Worker + D1 바인딩 + vinext 응답 저장소(선택).** 앱 코드가 `cloudflare:workers`의 `env.DB`를 직접 쓴다.
2. Next는 그대로 두고 OpenNext로 배포. 요청이 vinext를 지정했으므로 제외.
3. Hyperdrive로 Postgres 유지. 요청이 D1을 지정했으므로 제외.

## 설계

| 지금                         | 옮긴 뒤                                                         |
| ---------------------------- | --------------------------------------------------------------- |
| Next 서버(Dokploy)           | Worker `gdgoc-yonsei-web`(vinext, `yonyoung-web`과 같은 구성)   |
| PostgreSQL                   | D1 `gdgoc-yonsei-db`. 새 SQLite 기준 마이그레이션 하나에서 시작 |
| Redis 캐시                   | vinext Response Store(R2 본문 + Durable Object 메타데이터)      |
| R2 presigned PUT             | 그대로(S3 API). 브라우저 업로드 경로가 바뀌지 않는다            |
| 첫 방문 때 도는 일일 정리    | Cron Trigger에서 `runDailyMaintenance`                          |
| `sharp`(소셜 이미지·정리)    | Workers에서 도는 대체물(wasm 또는 Images 바인딩)                |
| `undici` Agent(URL 가져오기) | Workers `fetch`, 리다이렉트 수동 처리. 주소 검사는 유지         |
| Traefik의 `X-Forwarded-For`  | `CF-Connecting-IP`                                              |

### D1 규칙

- 시각은 `integer`(`timestamp_ms`)로 저장해 TS에서는 계속 `Date`다. 세션 `startAt`/`endAt`의 "서울 벽시계 + UTC 라벨"은 그대로다.
- enum은 `text` + CHECK, `jsonb`는 `text`(json 모드), uuid는 앱에서 만든다. 외래 키 동작은 유지한다.
- D1에는 대화형 트랜잭션이 없다. 읽고-검사하고-쓰던 곳은 `db.batch`로 바꾸고, 잠금 대신
  **배치 안에서 조건을 다시 확인해 어긋나면 배치 전체를 실패시키는 문장**을 넣는다. 동시성 테스트를 먼저 쓴다.
- 쿼리당 바인딩 변수 100개 제한: 여러 행 INSERT와 `inArray`를 나눈다.
- 정규식·`LATERAL`·`date_trunc`·`percentile_cont`는 GLOB/LIKE, 상관 서브쿼리, `strftime`, 창 함수로 옮긴다.

### 도메인

- Worker 확인 주소 `gdgoc.moveto.kr`(프록시 `AAAA 100::`) + 라우트 `gdgoc.moveto.kr/*`, `gdgoc.yonsei.ac.kr/*`.
- 커스텀 호스트네임 `gdgoc.yonsei.ac.kr`을 만들고 학교에 아래를 요청한다. 모두 허용된 레코드 종류다.
  1. `_cf-custom-hostname.gdgoc` TXT: 소유 확인(전환 전에 등록)
  2. `_acme-challenge.gdgoc` CNAME: 인증서 발급·자동 갱신(전환 전에 등록)
  3. 1·2가 Active가 된 뒤 `gdgoc`의 A를 지우고 `CNAME gdgoc.moveto.kr`

### 전환 순서 (데이터가 갈라지지 않게)

학교 DNS가 바뀌는 시각은 우리가 정할 수 없고 전파 중에는 두 서버가 함께 요청을 받는다. 그래서
DNS보다 먼저 옛 서버를 새 Worker로 넘긴다.

1. Worker·D1 배포, 백업 사본으로 이전 연습, 전체 기능 검증
2. 옛 앱의 쓰기를 멈추고 최종 데이터 복사, 행 수·내용 대조
3. 옛 서버의 프록시가 모든 요청을 Worker로 넘기게 한다. 이때부터 D1만 쓴다
4. 학교가 레코드를 바꾼다. 안정된 뒤 Dokploy를 정리한다

2~4는 운영을 바꾸므로 각각 사용자 확인을 받고 실행한다. 3단계 전까지는 아무것도 되돌릴 필요가 없다.
Postgres와 Dokploy 앱은 사용자가 지우라고 할 때까지 남긴다.

## 완료 기준

- 단위 테스트(D1과 같은 SQLite에서), 타입 검사, 린트 통과. 동시성 검사 포함.
- 기존 e2e를 로컬 Workers 런타임 빌드에서 실행해 통과.
- 배포된 `gdgoc.moveto.kr`에서 공개 페이지, 404, 소셜 이미지, 로그인, 관리자 쓰기, 업로드, MCP, 분석 수집을 확인.
- 이전한 모든 테이블의 행 수와 내용 해시가 원본과 같다.
