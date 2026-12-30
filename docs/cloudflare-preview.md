# 시험 배포 (preview)

운영과 아무것도 나눠 쓰지 않는 Worker를 `https://gdgoc-preview.moveto.kr`에 올린다. 만든 데이터만 넣는다. 운영에서 복사한 데이터는 넣지 않는다.

|                | 시험 배포                                | 운영                                    |
| -------------- | ---------------------------------------- | --------------------------------------- |
| 빌드 모드      | `preview`                                | `production`(기본값)                    |
| Worker         | `gdgoc-yonsei-web-preview`               | `gdgoc-yonsei-web`                      |
| 주소           | `gdgoc-preview.moveto.kr`                | `gdgoc.yonsei.ac.kr`, `gdgoc.moveto.kr` |
| D1             | `gdgoc-yonsei-db-preview`                | `gdgoc-yonsei-db`                       |
| 캐시 버킷      | `gdgoc-yonsei-preview-response-store`    | `gdgoc-yonsei-response-store`           |
| 이미지 버킷    | `gdgoc-yonsei-dev`                       | `gdgoc-yonsei`                          |
| 백업 버킷      | `gdgoc-yonsei-preview-db-backup`         | `gdgoc-yonsei-db-backup`                |
| 메일           | 보내지 않는다(키가 있어도 코드가 막는다) | 보낸다                                  |
| Search Console | 연결하지 않는다                          | 연결한다                                |
| 검색 노출      | 모든 응답에 noindex                      | `gdgoc.yonsei.ac.kr`만 노출             |

값은 모두 [`lib/deployment-targets.ts`](../lib/deployment-targets.ts)에 있다. 번들에 박히는 주소와 Worker 설정이 같은 표를 읽으므로 섞인 빌드는 나오지
않는다. 다른 모드로 만든 빌드를 올리려고 하면 `cf`가 거절한다(`The Build Output was created with mode …`). 그래서 `--mode`를 언제나 적는다.

## 처음 한 번

```bash
npx wrangler d1 create gdgoc-yonsei-db-preview --location apac
npx wrangler r2 bucket create gdgoc-yonsei-preview-response-store
npx wrangler r2 bucket create gdgoc-yonsei-preview-db-backup
npx wrangler r2 bucket lifecycle add gdgoc-yonsei-preview-db-backup expire-backups --expire-days 89
npx cf d1 migrations apply <새 D1의 ID> --dir drizzle
```

만든 데이터를 넣는다. `wrangler`는 설정 파일의 폴더에 있는 로컬 D1만 읽으므로 시드한 상태를 임시 폴더로 복사한다. 원격 D1은 외래 키를 문장마다
검사하므로 부모 표부터 차례로 내보낸다. 로컬에서 로그인해 본 적이 있으면 그 계정도 들어 있으므로, 먼저 `rm -r .cloudflare/state`로 비우고 시드한다.

```bash
pnpm db:migrate && pnpm db:seed
W=$(mktemp -d) && mkdir -p "$W/.wrangler/state" && cp -R .cloudflare/state/v3 "$W/.wrangler/state/v3"
echo '{"name":"seed","compatibility_date":"2026-12-20","d1_databases":[{"binding":"DB","database_name":"gdgoc-yonsei-db","database_id":"a21fb5b9-8fef-44dd-a120-e1651c6ada52"}]}' > "$W/wrangler.json"
for t in generations tags user analytics_sessions parts projects sessions analytics_page_views \
  analytics_events projects_to_tags users_to_parts users_to_projects userToSession; do
  npx wrangler d1 export gdgoc-yonsei-db --local --no-schema --table "$t" --cwd "$W" --output "$W/$t.sql" || break
  cat "$W/$t.sql" >> "$W/data.sql"
done
npx wrangler d1 execute gdgoc-yonsei-db-preview --remote --yes --file "$W/data.sql"
```

이 밖에 필요한 것:

- GitHub·Google OAuth 앱에 콜백 주소 `https://gdgoc-preview.moveto.kr/api/auth/callback/github`, `…/google`을 더한다. 운영 앱과 따로 만드는 편이 안전하다.
- 버킷 `gdgoc-yonsei-dev`의 CORS에 origin `https://gdgoc-preview.moveto.kr`을 더한다. 브라우저가 R2로 바로 올린다.
- 처음 로그인한 계정은 승인 전이다. 역할은 D1에서 직접 바꾼다.

## 배포

비밀값 7개를 저장소 밖의 JSON 파일에 둔다: `BETTER_AUTH_SECRET`(운영과 다른 값, 32자 이상), `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `GOOGLE_CLIENT_ID`,
`GOOGLE_CLIENT_SECRET`, `R2_ACCESS_KEY`, `R2_SECRET_KEY`. **R2 키는 `gdgoc-yonsei-dev`에만 쓸 수 있는 토큰이어야 한다.** 운영의 비밀값 파일을 쓰지 않는다.
`cf`는 선언하지 않은 이름도 그대로 올린다.

```bash
export CLOUDFLARE_ACCOUNT_ID=<계정 ID>      # 없거나 형식이 틀리면 빌드가 실패한다
pnpm build --mode preview
npx cf deploy --prebuilt --mode preview --dry-run                                   # 올리지 않고 바인딩만 확인한다
npx cf deploy --prebuilt --mode preview --secrets-file <파일>                        # 첫 배포
```

비밀값이 하나라도 없으면 배포가 거절된다. 다음 배포부터는 `--secrets-file`을 빼도 앞의 값이 이어진다.
