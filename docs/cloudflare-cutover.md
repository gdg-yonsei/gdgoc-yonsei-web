# Cloudflare 전환 순서

운영을 Dokploy(Next.js 서버, PostgreSQL, Redis)에서 Cloudflare(Worker `gdgoc-yonsei-web`, D1 `gdgoc-yonsei-db`)로 옮기는 순서다.
왜 이렇게 옮기는지는 [설계](./superpowers/specs/2026-12-25-cloudflare-migration-design.md)에 있다.

**아직 운영을 옮기지 않았다.** 원격에서 해 봐야 아는 것은 "확인 전"으로 적었다. 실행하면서 결과로 고친다.

## 지켜야 할 것

- **전환이 끝나기 전에 `feat/cloudflare-migration`을 `main`에 머지하지 않는다.** Dokploy Auto Deploy가 `main`의 push를 CI와 무관하게 바로
  운영에 올리는데, 이 코드는 그 서버에서 돌지 않는다.
- 학교 DNS가 바뀌는 시각은 우리가 정할 수 없고, 바뀌는 동안에는 두 서버가 함께 요청을 받는다. 그래서 DNS보다 먼저 옛 서버가 모든 요청을
  Worker로 넘기게 한다. 쓰기를 받는 DB는 언제나 하나다.
- 진짜 데이터는 `gdgoc-yonsei-db`에만 넣는다. 시험 배포는 Worker, D1, 버킷이 모두 따로이고 만든 데이터만 쓴다.
- 비밀값은 이 문서, 저장소, 채팅에 적지 않는다. 이름만 적는다.
- Postgres와 Dokploy 앱은 소유자가 지우라고 할 때까지 남긴다.

## 누가, 무엇을 승인하나

**소유자**는 Cloudflare 계정과 Dokploy 서버의 주인이다. **작업자**는 명령을 실행하는 사람이나 AI다. 승인은 단계마다 그때 따로 받는다.

| 단계                                      | 실행                               | 소유자 승인 | 방문자에게 보이는 것                                                     |
| ----------------------------------------- | ---------------------------------- | ----------- | ------------------------------------------------------------------------ |
| 1. Auto Deploy 끄기                       | 소유자(Dokploy 화면)               | **필요**    | 없음                                                                     |
| 2. 준비(마이그레이션, 첫 배포, 복원 도구) | 작업자. 첫 DNS 요청은 소유자       | 첫 배포     | 없음                                                                     |
| 3. 연습(마침)                             | 작업자                             | **필요**    | 없음                                                                     |
| 4. 쓰기 멈추기                            | 작업자. 앱 재시작은 소유자         | **필요**    | 로그인, 관리자 저장, 세션 신청, MCP 쓰기가 안 된다. 공개 페이지는 보인다 |
| 5. 마지막 복사와 확인                     | 작업자. Dokploy 백업 실행은 소유자 | **필요**    | 4와 같음                                                                 |
| 6. 새 Worker 버전 배포                    | 작업자                             | 5에 포함    | 4와 같음                                                                 |
| 7. 진짜 주소로 마지막 확인                | 작업자와 소유자(로그인)            |             | 4와 같음                                                                 |
| 8. 옛 서버가 Worker로 넘기기              | 소유자(Traefik), 작업자(확인)      | **필요**    | 쓰기가 다시 된다                                                         |
| 9. 복사 완료 표시                         | 작업자                             | **필요**    | 없음                                                                     |
| 10. 두 번째 DNS 요청                      | 소유자 → 학교 정보통신처           | **필요**    | 없음                                                                     |
| 11. 머지와 뒷정리                         | 작업자, 소유자                     | **필요**    | 없음                                                                     |

## 1. Auto Deploy 끄기

Dokploy에서 앱 `official-website-nextjs`의 **Auto Deploy**를 끈다. 이 뒤로 `main`에 push해도 운영은 그대로다.

확인: `main`에 다음 커밋이 들어간 뒤 Dokploy의 배포 목록에 새 항목이 없다.

## 2. 준비

운영에 영향이 없으므로 2-3까지는 며칠 전에 끝낸다. 명령은 저장소 맨 위에서 실행하고, `wrangler`와 `cf`는 `npx`로 부른다.

### 2-1. 마이그레이션

```bash
npx cf d1 migrations apply a21fb5b9-8fef-44dd-a120-e1651c6ada52 --dir drizzle
npx wrangler d1 time-travel info gdgoc-yonsei-db      # 빈 DB의 bookmark를 적어 둔다
```

- `--dir drizzle`을 빼면 실패한다. `wrangler d1 migrations apply`는 이 저장소에 wrangler 설정 파일이 없어 쓸 수 없다.
- 적어 둔 bookmark는 5단계에서 DB를 비우는 데 쓴다. 2026-12-26 첫 배포 직전의 값은 `00000002-00000006-0000514d-850739d4b129d462aeec1d5a7421a643`이다. 30일이 지났거나 그 뒤에 마이그레이션을 더 적용했으면 다시 적는다.

### 2-2. 비밀값과 첫 배포

비밀값의 이름은 `cloudflare.config.ts`의 `bindings.secret()` 목록 8개다: `BETTER_AUTH_SECRET`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`,
`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `R2_ACCESS_KEY`, `R2_SECRET_KEY`, `RESEND_API_KEY`. 값은 Dokploy의 Next.js 앱 환경 변수에 있다.
Search Console의 `GSC_*`는 옛 서버에도 없었다. 쓸 때 [`architecture/analytics.md`](./architecture/analytics.md)대로 더한다.

- **`BETTER_AUTH_SECRET`은 옛 서버와 같은 값이어야 한다.** 다르면 모두 로그아웃되고, 옮긴 MCP 서명 키를 읽지 못한다.
- 나중에 값을 바꿀 때는 `npx wrangler secret put <이름> --name gdgoc-yonsei-web`.
- 비밀값을 저장소 밖의 JSON 파일에 모아 첫 배포 때 함께 넣는다. 8개 중 하나라도 없으면 배포가 거절된다. 끝나면 파일을 지운다.
- `CLOUDFLARE_ACCOUNT_ID`만 셸에 넣으면 된다. 없거나 형식이 틀리면 빌드가 실패한다. 주소와 버킷은 [`lib/deployment-targets.ts`](../lib/deployment-targets.ts)의
  값으로 정해지고 셸이나 `.env`의 값은 쓰지 않는다.

```bash
export CLOUDFLARE_ACCOUNT_ID=<계정 ID>
pnpm build --mode production
npx cf deploy --prebuilt --mode production --dry-run                     # 올리지 않고 이름과 바인딩만 확인한다
npx cf deploy --prebuilt --mode production --secrets-file <파일>          # 첫 배포
npx cf deploy --prebuilt --mode production                               # 이후 배포(빌드부터 다시). 앞의 비밀값이 이어진다
```

시험 배포(`gdgoc-preview.moveto.kr`)는 [따로 적은 순서](./cloudflare-preview.md)를 따른다. 다른 모드의 빌드를 올리려고 하면 `cf`가 거절한다.

확인: `https://gdgoc.moveto.kr/ko`가 200이다. 아직 빈 DB라 목록은 비어 있다. 로그인은 `BETTER_AUTH_URL`이 진짜 주소라 여기서 되지 않는다.

### 2-3. 첫 번째 DNS 요청

학교 DNS에 아래 두 개를 **더해 달라고** 요청한다. 지금 사이트는 바뀌지 않는다. 값은 Cloudflare 대시보드의 존 `moveto.kr` → SSL/TLS →
Custom Hostnames → `gdgoc.yonsei.ac.kr`에서 본다.

| 이름                                     | 종류  | 쓰임                    |
| ---------------------------------------- | ----- | ----------------------- |
| `_cf-custom-hostname.gdgoc.yonsei.ac.kr` | TXT   | 도메인 소유 확인        |
| `_acme-challenge.gdgoc.yonsei.ac.kr`     | CNAME | 인증서 발급과 자동 갱신 |

확인: 대시보드에서 호스트네임과 인증서가 모두 **Active**다. 7단계와 8단계는 이 상태가 되어야 할 수 있다.

### 2-4. 복원 도구와 백업 확인

**운영 Postgres의 외부 포트(`129.154.50.184`)는 암호화(TLS)를 지원하지 않는다.** 회원 정보와 토큰이 그대로 인터넷을 지나므로 이 포트로 데이터를
내려받지 않는다. Dokploy가 비공개 버킷 `gdgoc-yonsei-backup`에 올린 백업을 HTTPS로 받아 이 컴퓨터의 PostgreSQL에 복원하고, 거기서 내보낸다.

- `brew install postgresql@18`. 프로그램은 `/opt/homebrew/opt/postgresql@18/bin`에 있다. 서비스는 켜지 않는다.
- Dokploy → Official Website → PostgreSQL → Backups의 매일 백업(한국 시간 0시, 30개 보관)이 어제까지 있는지 본다.

## 3. 연습 (2026-12-26에 마침)

2026-12-26 0시 백업(압축 384KB, 복원하면 12MB)으로 5-2~5-4를 연습 전용 D1에 해 보았다. 표 32개가 모두 같았고, 끝난 뒤 그 D1과 파일을 지웠다.

| 단계                               | 걸린 시간 |
| ---------------------------------- | --------- |
| 백업 복원                          | 몇 초     |
| export                             | 5초       |
| 원격 D1에 넣기(한 파일, 1.6MB)     | 7초       |
| 원격 D1에 넣기(파일 28개를 하나씩) | 180초     |
| 원격 D1 덤프                       | 8~9초     |
| verify                             | 3~5초     |
| Time Travel로 비우기               | 14초      |

다시 연습할 때는 `gdgoc-yonsei-db`가 아니라 새 D1을 만들어 쓰고 통째로 지운다. Time Travel로 비운 DB는 30일 동안 되돌릴 수 있어 회원 정보가 남는다.
`--final`은 붙이지 않는다. 진짜 회원 정보를 쓰므로 소유자 승인을 받는다.

## 4. 쓰기 멈추기 (승인)

공개 페이지는 계속 보이게 두고 Postgres만 읽기 전용으로 바꾼다. 접속 정보는 Dokploy의 PostgreSQL → Connection에 있다.
옛 사이트도 이 외부 주소로 DB에 접속한다. 8단계가 끝나기 전에 외부 포트를 닫거나 DB 비밀번호만 바꾸면 사이트가 멈춘다.
암호화되지 않는 연결이므로 아래처럼 설정을 바꾸는 명령만 보내고 회원 정보는 조회하지 않는다.

```bash
export POSTGRES_SOURCE_URL='…'      # 운영 DB 주소. 셸 기록에 남지 않게 넣는다. 5단계에서는 로컬 주소로 바꾼다
psql "$POSTGRES_SOURCE_URL" -c 'alter database "<DB 이름>" set default_transaction_read_only = on'
```

이 설정은 **새 연결부터** 적용된다. 이미 열린 연결은 계속 쓸 수 있으므로 Dokploy에서 앱을 **재시작**한다. 다시 빌드하지 않는다.
연결만 끊는 방법(`pg_terminate_backend`)은 쓰지 않는다. 연습에서 옛 앱의 드라이버가 끊긴 뒤 다시 연결하지 못하고 멈췄다.

확인:

```bash
psql "$POSTGRES_SOURCE_URL" -c 'create table cutover_check ()'   # cannot execute CREATE TABLE in a read-only transaction
psql "$POSTGRES_SOURCE_URL" -c 'select pid, backend_start from pg_stat_activity where datname = current_database() order by 2'
```

두 번째 명령에서 모든 연결의 시작 시각이 재시작한 뒤여야 한다. 공개 사이트도 열어 본다. 이 시각부터 8단계까지가 쓰기가 멈춘 시간이다.

## 5. 마지막 복사와 확인 (승인)

SQL 파일과 덤프에는 회원 정보와 토큰이 들어 있다. `umask 077`을 먼저 하고, 모두 새 폴더 하나에만 둔다. 화면에는 개수만 나온다.

### 5-1. D1 비우기

Worker를 열어 본 적이 있으면 D1에 이미 행이 있다(서명 키, 방문 기록). 그대로 두면 확인이 실패하므로 2-1에서 적은 시점으로 되돌린다.
**되돌리면 그 뒤에 D1에 쓴 것이 모두 사라진다. 8단계가 끝난 뒤에는 절대 하지 않는다.**

```bash
npx wrangler d1 time-travel restore gdgoc-yonsei-db --bookmark <2-1의 bookmark>
```

이때부터 6단계까지는 `gdgoc.moveto.kr`을 열지 않는다.

### 5-2. 마지막 백업, 내보내기, 넣기

1. 4단계로 쓰기가 멈춘 **뒤에** Dokploy의 Backups에서 백업을 한 번 직접 실행한다. 이 파일이 옮길 원본이자 마지막 전체 백업이다. 앞서 뜬 백업을 쓰면 그 뒤에 쓴 내용이 빠진다.
2. 버킷에서 방금 생긴 파일의 이름과 시각을 확인한다. 4단계보다 늦은 시각이어야 한다.

```bash
npx cf r2 objects list --bucket-name gdgoc-yonsei-backup --prefix official-website-postgresql-awtayt/
```

3. 받아서 복원하고, 내보내서 넣는다.

```bash
umask 077
W="$HOME/gdgoc-cutover"; mkdir "$W"; D="$W/out"       # 둘 다 없는 폴더여야 한다
P=/opt/homebrew/opt/postgresql@18/bin; export LC_ALL=en_US.UTF-8
npx wrangler r2 object get "gdgoc-yonsei-backup/<백업 파일 이름>" --remote --file "$W/backup.sql.gz"
gunzip "$W/backup.sql.gz"                             # 이름은 .sql이지만 pg_restore용 형식이다
$P/initdb -D "$W/pg" -U postgres -A trust --encoding=UTF8 --locale=C
$P/pg_ctl -D "$W/pg" -w -l "$W/pg.log" -o "-c listen_addresses=127.0.0.1 -p 55439 -k $W -c timezone=UTC" start
export POSTGRES_SOURCE_URL=postgres://postgres@127.0.0.1:55439/postgres
$P/pg_restore -d "$POSTGRES_SOURCE_URL" --no-owner --no-privileges --exit-on-error "$W/backup.sql"

npx tsx scripts/migrate/postgres-to-d1.ts export "$D"
cat "$D"/[0-9]*.sql > "$D/all.sql"                    # 이름 순서가 외래 키 순서다
npx wrangler d1 execute gdgoc-yonsei-db --remote --yes --file "$D/all.sql"
```

실패하면 이어서 하지 말고 5-1부터 다시 한다(`$D`는 지우고 다시 만든다).

D1에 없는 표나 열이 원본에 있으면 도구가 멈춘다.

### 5-3. 덤프

```bash
npx wrangler d1 export gdgoc-yonsei-db --remote --output "$D/dump.sql"
```

### 5-4. 확인

```bash
npx tsx scripts/migrate/postgres-to-d1.ts verify "$D/dump.sql" --final
```

- 통과: 표 32개가 모두 `ok`이고 `FAIL`이 없으며 종료 코드가 0이다. `$D/mark-complete.sql`이 생긴다. **아직 넣지 않는다**(9단계).
- `note … became equal in milliseconds`는 오류가 아니다. Postgres는 마이크로초, D1은 밀리초까지 저장해서 같은 시각이 된 행의 수다.
- `DIFF`나 `FAIL`이 있으면 다음으로 가지 않는다. 쓰기가 정말 멈췄는지(4단계) 보고 5-1부터 다시 한다. 표시 파일은 생기지 않는다.
- `--final` 없이 부르면 연습으로 보고 표시 파일을 만들지 않는다.

## 6. 새 Worker 버전 배포

D1에 SQL을 직접 넣으면 캐시가 무효화되지 않는다. 빈 DB로 그린 페이지가 남아 있을 수 있다. 캐시(Response Store)는 Worker 버전마다 따로라,
**코드가 같아도 새 버전을 배포**하면 빈 캐시로 시작한다. 배포 명령은 2-2와 같다.

확인: 가장 최근에 고친 프로젝트가 새 사이트에 보인다.

```bash
npx wrangler d1 execute gdgoc-yonsei-db --remote --command 'select g.name as generation, p.id, p.name from projects p join generations g on g.id = p."generationId" order by p."updatedAt" desc limit 1'
curl -s https://gdgoc.moveto.kr/en/project/<generation>/<id> | grep -c '<name>'      # 1 이상
node scripts/ci/smoke-test.mjs https://gdgoc.moveto.kr                  # GET 요청만 보낸다. 이 주소에서 모두 통과하는지는 확인 전
```

## 7. 진짜 주소로 마지막 확인

커스텀 호스트네임이 Active면 DNS를 바꾸기 전에도 진짜 주소로 Worker를 볼 수 있다. 이 컴퓨터에서만 Cloudflare로 간다.

```bash
IP=$(dig +short gdgoc.moveto.kr A | head -1)
curl -sI --resolve "gdgoc.yonsei.ac.kr:443:$IP" https://gdgoc.yonsei.ac.kr/ko      # 200, server: cloudflare, 인증서 오류 없음
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --user-data-dir="$(mktemp -d)" \
  --host-resolver-rules="MAP gdgoc.yonsei.ac.kr $IP" https://gdgoc.yonsei.ac.kr/ko
```

그 브라우저에서 확인한다. 로그인은 여기서 처음 해 볼 수 있다.

- [ ] 공개 페이지(홈, 세션, 프로젝트, 멤버, 캘린더)를 한국어와 영어로. 이미지가 보인다
- [ ] 없는 주소가 404다. 소셜 이미지가 나온다
- [ ] GitHub, Google, 패스키 로그인. 옛 서버에서 만든 로그인 세션이 그대로 되는지
- [ ] 관리자 목록과 상세, 분석 화면
- [ ] 시험용 프로젝트를 이미지와 함께 만들고 공개 페이지에 보이는지 본 뒤 지운다
- [ ] MCP 연결과 읽기 도구 하나

**이때 원래 있던 이미지를 바꾸거나 지우지 않는다.** 옛 사이트가 같은 버킷을 아직 쓰고 있다. 9단계 전에는 Worker가 이미지 삭제를 막지만, 그것에 기대지 않는다.

문제가 있으면 여기서 멈추고 [되돌리기](#되돌리기)의 첫 줄대로 한다. 잃는 데이터가 없다.

## 8. 옛 서버가 Worker로 넘기기 (승인)

옛 서버의 Traefik이 `gdgoc.yonsei.ac.kr`의 모든 요청을 Worker로 넘긴다. 이때부터 D1에만 쓴다.

Worker가 보는 접속 주소는 옛 서버 하나가 된다. 방문자 주소를 따로 넘기지 않으면 로그인·등록·방문 수집의 주소별 한도를 모든 방문자가 나눠 쓰게 되므로,
옛 서버만 아는 비밀값과 함께 방문자 주소를 헤더로 보낸다.

Traefik의 헤더 설정은 정해진 값만 보낼 수 있어 방문자 주소를 새 헤더에 옮겨 담지 못한다. 대신 Traefik이 스스로 적는 `X-Forwarded-For`를 쓴다.
Worker([`worker/cutover-proxy.ts`](../worker/cutover-proxy.ts))는 비밀값이 맞을 때만, 거기 적힌 주소 가운데 **옛 서버의 주소가 아닌 마지막 것**을 방문자로 본다.

Cloudflare는 Worker에 넘기기 전에 옛 서버의 주소를 덧붙이지 **않는다**. 2026-12-25에 시험 배포에서 쟀다. `198.51.100.7`을 보내면 그대로, `192.0.2.9, 198.51.100.7`을
보내도 그대로 오고, 보내지 않으면 없다. 덧붙이도록 바뀌어도 위 규칙은 같은 방문자를 찾는다.

**먼저 볼 것(Traefik의 정적 설정).** 방문자가 들어오는 entrypoint에 아래 둘이 없어야 한다. 기본값은 둘 다 꺼져 있다.

- `forwardedHeaders.insecure: true`. 있으면 방문자가 지어낸 `X-Forwarded-For`가 지워지지 않는다. Worker는 옛 서버의 것이 아닌 마지막 주소만 보므로 주소를 속이지는 못하지만, 끄는 것이 맞다.
- `forwardedHeaders.trustedIPs`에 방문자의 주소가 들어가는 넓은 대역(예: `0.0.0.0/0`).

Traefik의 접속 로그에 방문자의 진짜 공인 IP가 보이는지도 확인한다. `10.…`이나 `172.…` 같은 도커 안쪽 주소만 보이면 넘길 주소가 없는 것이므로 여기서 멈춘다.

비밀값을 만들어 Worker에 넣는다. 화면에 남기지 않게 파일로 다룬다. 선언하지 않은 이름이라 없어도 배포되고, 넣은 뒤의 배포에서도 이어진다.

```bash
umask 077
openssl rand -hex 32 > ~/cutover-proxy-secret
npx wrangler secret put CUTOVER_PROXY_SECRET --name gdgoc-yonsei-web < ~/cutover-proxy-secret
npx wrangler versions list --name gdgoc-yonsei-web      # 방금 생긴 버전의 ID를 적어 둔다
```

`secret put`은 같은 코드에 비밀값을 더한 새 버전을 만들어 바로 배포한다. **8단계 뒤에 Worker를 되돌릴 때는 이 버전보다 앞으로 가지 않는다**([되돌리기](#되돌리기)).

옛 서버의 Traefik 동적 설정(파일)에 더한다. `entryPoints`와 `certResolver`의 이름은 그 서버의 기존 라우터와 같게 쓴다. `priority`가 기존 라우터보다 높아야 한다.

```yaml
http:
  routers:
    gdgoc-to-worker:
      rule: 'Host(`gdgoc.yonsei.ac.kr`)'
      priority: 1000
      entryPoints: [websecure]
      service: gdgoc-worker
      middlewares: [gdgoc-cutover]
      tls:
        certResolver: letsencrypt
  middlewares:
    gdgoc-cutover:
      headers:
        customRequestHeaders:
          X-Cutover-Proxy-Secret: '<비밀값>' # 방문자가 같은 이름으로 보낸 값은 덮어쓴다
  services:
    gdgoc-worker:
      loadBalancer:
        passHostHeader: true # Host는 gdgoc.yonsei.ac.kr 그대로 간다
        serversTransport: gdgoc-worker
        servers:
          - url: 'https://gdgoc.moveto.kr'
  serversTransports:
    gdgoc-worker:
      serverName: gdgoc.yonsei.ac.kr # 커스텀 호스트네임이 Active여야 인증서가 맞는다
```

비밀값을 옮겨 적었으면 `rm ~/cutover-proxy-secret`으로 파일을 지운다.

넘기기를 멈추려면 이 설정을 지운다. Traefik이 바로 다시 읽는다. 옛 Postgres는 아직 읽기 전용이므로 옛 서버로 돌아가려면 [되돌리기](#되돌리기)를 끝까지 따른다.

확인: `--resolve` 없이

```bash
curl -sI https://gdgoc.yonsei.ac.kr/ko | grep -i '^cf-ray'      # Worker를 거쳤으면 있다
node scripts/ci/smoke-test.mjs https://gdgoc.yonsei.ac.kr
```

- [ ] 평소 브라우저로 로그인하고 관리자 화면에서 하나를 고쳐 공개 페이지에 바로 보이는지
- [ ] 두 곳(예: 학교 와이파이와 휴대폰)에서 **새로 로그인**하고, 앱이 쓴 방문자 주소가 서로 다르고 각자의 공인 IP와 같은지 본다. IPv6는 앞 네 묶음(/64)만 같다

```bash
npx wrangler d1 execute gdgoc-yonsei-db --remote --command 'select "ipAddress", datetime("createdAt" / 1000, '"'unixepoch', '+9 hours'"') from session order by "createdAt" desc limit 2'
```

옛 서버의 주소(`129.154.50.184`)가 나오면 비밀값이 다르거나 `X-Forwarded-For`가 오지 않는 것이다. 그대로 두면 몇 사람의 로그인만으로 모두가 막히므로 다음으로 가지 않고 먼저 고친다.

## 9. 복사 완료 표시 (승인)

D1에 이 표시가 없으면 Worker는 운영 버킷의 이미지를 지우거나 고치지 않는다(`lib/server/storage/removal-gate.ts`). 하루 한 번 도는 정리도 아무것도
하지 않고, 관리자가 바꾸거나 지운 이미지도 버킷에 그대로 남는다. 새 이미지는 올릴 수 있다. 그동안 남긴 이미지의 수는 Worker 로그의 `r2.removal-gate`에 나온다.

남긴 이미지는 D1에 적어 두고, 표시를 넣은 뒤 처음 도는 정리(03:17)가 아직 쓰이는 곳이 없는지 다시 보고 지운다. **그때까지는 지운 사진도 주소를 아는 사람이 볼 수 있으므로** 8단계와
9단계 사이를 길게 두지 않는다.

표시를 넣으면 바로 관리자의 이미지 교체·삭제가, 다음 03:17(서울)부터 정리가 **운영 버킷의 이미지를 지운다.** 그래서 8단계의 확인이 모두 끝나고 옛 서버로 되돌리지 않기로 한 뒤, 맨 마지막에 넣는다.

```bash
npx wrangler d1 execute gdgoc-yonsei-db --remote --yes --file "$D/mark-complete.sql"
npx wrangler d1 execute gdgoc-yonsei-db --remote --command "select name, datetime(\"finishedAt\" / 1000, 'unixepoch', '+9 hours') from maintenance_tasks where name = 'postgres-copy'"
$P/pg_ctl -D "$W/pg" -m fast stop
rm -r "$W"
```

확인: 행이 하나 나온다. 다음 날 Worker 로그에서 `maintenance.` 오류가 없는지 본다.

## 10. 두 번째 DNS 요청 (승인)

학교에 `gdgoc.yonsei.ac.kr`의 `A 129.154.50.184`를 지우고 **`CNAME gdgoc.moveto.kr`** 로 바꿔 달라고 요청한다. 2-3의 두 레코드는 그대로 둔다(인증서 갱신에 계속 쓴다).
서두를 필요는 없다. 바뀌기 전에도 8단계 덕분에 모두 Worker가 답한다. 대신 그동안은 옛 서버가 꺼지면 사이트도 멈춘다.

확인: `dig +short gdgoc.yonsei.ac.kr`이 `gdgoc.moveto.kr.`과 Cloudflare 주소를 돌려주고, 8단계의 확인을 다시 통과한다.

## 11. 머지와 뒷정리 (승인)

1. 8단계가 안정된 뒤 `feat/cloudflare-migration`을 `main`에 머지한다. Auto Deploy가 꺼져 있는지 한 번 더 본다. 이후 배포는 [`architecture/ci-cd.md`](./architecture/ci-cd.md)를 따른다.
2. DNS가 바뀐 것을 확인한 뒤 `cloudflare.config.ts`의 `ALIAS_REDIRECT`를 `on`으로 바꿔 배포한다. `gdgoc.moveto.kr`로 온 방문을 진짜 주소로 보낸다(301). 그 전에는
   켜지 않는다. 7단계까지는 그 주소로 새 사이트를 확인하고, 옛 서버가 넘기는 동안에는 한 바퀴 더 돈다.
3. DNS가 바뀌고 옛 서버의 접속 로그에 `gdgoc.yonsei.ac.kr` 요청이 더 오지 않으면, Traefik의 넘기기 설정과 Worker의 비밀값(`npx wrangler secret delete CUTOVER_PROXY_SECRET --name gdgoc-yonsei-web`)을 **둘 다** 지운다.
   비밀값을 남겨 두면 그것을 아는 쪽이 방문자 주소를 마음대로 적을 수 있다.
4. Dokploy 앱, Postgres, Redis와 `gdgoc-yonsei-backup`의 백업은 소유자가 지우라고 할 때 지운다.
5. `dev` 브랜치의 사이트와 그 데이터베이스는 소유자가 정할 때까지 건드리지 않는다.

## 되돌리기

| 언제                           | 방법                                                                              | 잃는 것                                                 |
| ------------------------------ | --------------------------------------------------------------------------------- | ------------------------------------------------------- |
| 4~7단계                        | Postgres의 읽기 전용을 풀고 Dokploy에서 앱을 재시작한다(아래)                     | 없음(시험으로 D1에 쓴 것만)                             |
| 8단계 뒤, 코드만 잘못됐을 때   | Worker를 8단계에서 적은 버전이나 그 뒤의 버전으로 되돌린다. D1은 그대로다         | 없음                                                    |
| 8단계 뒤, 데이터가 잘못됐을 때 | D1을 Time Travel로 그 전 시점으로 되돌리고, 새 Worker 버전을 배포해 캐시를 비운다 | 그 시점 뒤의 모든 쓰기                                  |
| 8단계 뒤, 옛 서버로            | Traefik의 넘기기 설정을 지우고 읽기 전용을 푼 뒤 앱을 재시작한다                  | **D1에 쓴 것 전부.** D1 → Postgres로 옮기는 도구는 없다 |
| 10단계 뒤                      | 옛 서버로 돌아가려면 학교 DNS도 다시 바꿔야 한다. Worker나 D1만 되돌린다          | 위와 같음                                               |

읽기 전용 풀기. 이미 읽기 전용이라 `alter database`만 보내면 거절되므로 `begin read write`가 있어야 한다.

```bash
psql "$POSTGRES_SOURCE_URL" -c 'begin read write; alter database "<DB 이름>" reset default_transaction_read_only; commit'
```

Worker와 D1 되돌리기:

```bash
npx wrangler versions list --name gdgoc-yonsei-web
npx wrangler rollback <버전 id> --name gdgoc-yonsei-web
npx wrangler d1 time-travel restore gdgoc-yonsei-db --timestamp 2026-01-01T00:00:00Z      # 되돌릴 시각(UTC), 30일 안
```

비밀값은 Worker 버전에 묶여 있다. 8단계 앞의 버전으로 되돌리면 `CUTOVER_PROXY_SECRET`이 없어져, 방문자 모두가 옛 서버의 주소 하나로 세어지고 몇 사람의 로그인만으로
모두가 막힌다. `wrangler rollback`이 `The following secrets have changed`라고 물으면 `n`으로 멈추고 버전을 다시 고른다. 되돌린 뒤에는 `secret put`으로 다시 넣을 수도 없다. 최신 버전이
배포된 상태가 아니면 wrangler가 거절한다. 더 오래된 코드가 필요하면 그 커밋을 빌드해 새로 배포한다(2-2). 옛 서버가 넘기기를 멈춘 뒤(11-3)에는 상관없다.

9단계의 표시를 넣은 뒤 옛 서버로 돌아갈 때는, 그 사이에 정리가 지운 이미지가 옛 DB에 남아 있을 수 있다. R2에서 지운 객체는 되살릴 수 없다.

## 확인한 것과 확인 전인 것

로컬에서 확인했다(만든 데이터만 사용):

- PostgreSQL 18.7에서 `Asia/Seoul`과 `UTC` 서버 시간대로 각각 export → 로컬 D1 → 덤프 → verify. 표 32개가 모두 같다. 마이크로초 시각, NULL, 이모지, 긴 글, 가장 큰 번호를 지운 표를 넣었다.
- 내보낸 뒤 Postgres에서 이름 하나, 시각 1밀리초만 바꿔도 verify가 실패한다.
- 옮긴 뒤 새 태그와 기수의 번호가 지운 번호를 다시 쓰지 않는다.
- verify가 실패하거나 `--final`이 없으면 표시 파일이 생기지 않는다. 내보낸 파일에는 표시가 없다.
- 4단계의 읽기 전용 전환과 풀기, 읽기 전용 상태에서의 export.

첫 배포와 연습에서 확인한다:

- 옛 서버의 Traefik이 진짜 주소로 Worker에 넘기는 것과 방문자 주소
- Google 로그인, 패스키, 실제 메일 발송, 예약 작업

시험 주소(`gdgoc-preview.moveto.kr`)와 연습에서 확인했다(2026-12-25~26):

- GitHub 로그인, 이미지 크기 조절, 업로드, MCP 연결과 조회, 프로젝트·세션 만들기와 지우기, 가입 승인
- 실제 운영 데이터로 한 복사와 걸린 시간(3단계), Time Travel로 비우기
