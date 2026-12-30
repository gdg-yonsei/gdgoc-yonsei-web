# Cloudflare 전환 기록

운영을 Dokploy(Next.js 서버, PostgreSQL, Redis)에서 Cloudflare(Worker `gdgoc-yonsei-web`, D1 `gdgoc-yonsei-db`)로 옮긴 기록과, 옮긴 뒤에도 쓰는 내용이다.
왜 이렇게 옮겼는지는 [설계](./superpowers/specs/2026-12-25-cloudflare-migration-design.md)에 있다.

**2026-12-30에 전환을 마쳤다.** `gdgoc.yonsei.ac.kr`은 새 Worker가 답하고, `gdgoc-yonsei-db`가 진짜 데이터다.

## 지켜야 할 것

- **`gdgoc-yonsei-db`를 비우거나 옛 데이터를 다시 넣지 않는다.** 전환 전의 절차에는 D1을 비우고 다시 복사하는 단계가 있었다. 이제 하면 운영 데이터가 사라진다.
- 진짜 데이터는 `gdgoc-yonsei-db`에만 넣는다. 시험 배포는 Worker, D1, 버킷이 모두 따로이고 만든 데이터만 쓴다.
- 비밀값은 이 문서, 저장소, 채팅에 적지 않는다. 이름만 적는다.
- 옛 PostgreSQL, Dokploy 앱, 버킷 `gdgoc-yonsei-backup`의 백업은 소유자가 지우라고 할 때까지 남긴다.

## 옮긴 과정

| 언제(한국 시간)  | 한 일                                                                                                                                                             |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-12-26       | 백업으로 연습하고, 운영 Worker를 처음 배포했다. 11시 6분에 만든 백업을 D1에 옮겼다. 표 32개가 모두 같았다                                                         |
| 2026-12-29 오후  | 학교가 DNS 요청 두 개를 함께 적용했다. 계획보다 먼저 방문자가 새 Worker로 왔다                                                                                    |
| 2026-12-30 07:35 | 옛 앱을 멈추고 마지막 백업을 만들어 D1과 줄 단위로 비교했다. 방문 기록 17건과 내부 작업 기록만 달랐고, 옮기지 않았다                                              |
| 2026-12-30 07:36 | 복사 완료 표시(`maintenance_tasks`의 `postgres-copy`)를 넣었다. 이때부터 사진을 바꾸거나 지우면 운영 버킷에서도 지운다([`uploads.md`](./architecture/uploads.md)) |
| 2026-12-30       | Dokploy의 Auto Deploy를 끄고 옛 PostgreSQL의 외부 포트를 닫았다                                                                                                   |

원래 계획은 옛 서버의 쓰기를 멈추고 다시 복사한 뒤 DNS를 바꾸는 것이었다. DNS가 먼저 바뀌어 옛 서버가 요청을 넘기는 단계는 쓰지 않았다.
단계별 명령은 `git show c4432ab9:docs/cloudflare-cutover.md`에 있다. 기록으로만 보고 다시 실행하지 않는다.

## 비밀값과 배포

비밀값의 이름은 `cloudflare.config.ts`의 `bindings.secret()` 목록 8개다: `BETTER_AUTH_SECRET`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`,
`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `R2_ACCESS_KEY`, `R2_SECRET_KEY`, `RESEND_API_KEY`.
Search Console의 `GSC_*`는 넣지 않았다. 쓸 때 [`architecture/analytics.md`](./architecture/analytics.md)대로 더한다.

- 배포하면 앞의 비밀값이 이어진다. 평소의 배포 방법은 [`architecture/ci-cd.md`](./architecture/ci-cd.md)에 있다.
- 값을 바꿀 때는 `npx wrangler secret put <이름> --name gdgoc-yonsei-web`.
- `BETTER_AUTH_SECRET`을 바꾸면 모두 로그아웃되고, 저장된 MCP 서명 키를 읽지 못한다.
- Worker를 새로 만들 때는 8개를 저장소 밖의 JSON 파일에 모아 첫 배포에 `--secrets-file <파일>`로 함께 넣는다. 하나라도 없으면 배포가 거절된다. 끝나면 파일을 지운다.

## 되돌리기

| 무엇이 잘못됐나  | 방법                                                               | 잃는 것                |
| ---------------- | ------------------------------------------------------------------ | ---------------------- |
| 코드             | Worker를 앞의 버전으로 되돌린다. D1은 그대로다                     | 없음                   |
| 데이터           | D1을 Time Travel로 되돌리고, 새 Worker 버전을 배포해 캐시를 비운다 | 그 시점 뒤의 모든 쓰기 |
| R2에서 지운 사진 | 되살릴 수 없다. Time Travel은 R2를 되돌리지 않는다                 |                        |

```bash
npx wrangler versions list --name gdgoc-yonsei-web
npx wrangler rollback <버전 id> --name gdgoc-yonsei-web
npx wrangler d1 time-travel restore gdgoc-yonsei-db --timestamp 2027-01-01T00:00:00Z      # 되돌릴 시각(UTC), 30일 안
```

**Time Travel은 2026-12-30 07:36(UTC로 12월 29일 22:36)보다 앞으로 되돌리지 않는다.** 복사 완료 표시가 없어져 사진 삭제가 다시 막힌다.

옛 서버로는 돌아가지 않는다. D1에서 PostgreSQL로 옮기는 도구가 없어 전환 뒤에 쓴 것을 모두 잃고, 학교 DNS도 다시 바꿔야 한다.

## 남은 일

- [ ] GitHub, Google, 패스키로 **새로** 로그인해 본다. 옛 서버에서 만든 로그인 세션이 이어지는 것은 확인했다
- [ ] 운영에서 메일이 실제로 가는지, 매일 03:17에 도는 정리가 오류 없이 끝나는지 본다
- [x] `gdgoc.moveto.kr`로 온 방문을 진짜 주소로 보낸다(301, `cloudflare.config.ts`의 `ALIAS_REDIRECT`)
- [ ] 쓰지 않은 넘기기 코드([`worker/cutover-proxy.ts`](../worker/cutover-proxy.ts)와 `worker/index.ts`의 호출)를 지운다. 비밀값 `CUTOVER_PROXY_SECRET`은 넣은 적이 없다
- [x] D1을 매일 파일로 백업한다([`handoff.md`](./handoff.md)의 "백업")
- [x] 백업은 Cloudflare 계정 안에만 둔다(2026-12-30 소유자 결정)
- [ ] 옛 PostgreSQL, Dokploy 앱, `dev` 사이트와 그 데이터베이스를 언제 지울지 소유자가 정한다
