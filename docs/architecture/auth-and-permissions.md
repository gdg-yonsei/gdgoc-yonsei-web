# 인증과 권한

## 1. 로그인 (Better Auth)

설정 파일: [`auth.ts`](../../auth.ts), 라우트: `app/api/auth/[...all]/route.ts`

| 방식                       | 비고                                                     |
| -------------------------- | -------------------------------------------------------- |
| GitHub, Google 소셜 로그인 | 같은 이메일이면 계정을 연결한다                          |
| 패스키(WebAuthn)           | 소셜 로그인 후 프로필 화면에서 기기를 먼저 등록해야 한다 |

- 로그인 세션은 DB(`session` 테이블, Drizzle `authSessions`) + 쿠키. 동아리 "세션"(`sessions` 테이블)과 헷갈리지 않도록 코드에서는 `authSessions`로 부른다. 서버 코드는 `getAuthSession()`(React `cache()`로 요청당 한 번)으로 읽는다.
- DB 테이블 이름은 Auth.js 시절 이름을 유지한다. 그래서 `drizzleAdapter`의 `schema`에서 Better Auth 모델과 Drizzle 테이블을 직접 연결한다.
- 로그인 화면: `/auth/sign-in`. 관리자 페이지에 로그인 없이 오면 여기로 보낸다. `error` 쿼리는 알려진 코드만 고정 문구로 보인다. 소셜 로그인 시작(Server Action)에는 호출 제한(주소당 10초에 20번)이 걸린다.
- 호출 제한이 쓰는 방문자 주소는 `lib/server/client-address.ts`가 정한다. Cloudflare가 요청마다 직접 써 넣는 `CF-Connecting-IP`만 읽고, 방문자가 쓸 수 있는 `X-Forwarded-For`는 보지 않는다. Better Auth도 같은 설정을 쓴다.
- 호출 제한은 모든 isolate가 함께 센다(`lib/server/rate-limit/`, Durable Object `RateLimiter`). Better Auth의 제한도 같은 곳에 센다(`auth-storage.ts`).
  부를 수 없으면 같은 한도를 그 isolate의 메모리에서 센다. 로그인이 멈추지 않으면서 한도 없이 열리지도 않는다. 방문 수집만은 이때 이벤트를 버린다.
- 앱이 쓰지 않는 Better Auth 쓰기 엔드포인트(`/update-user`, 계정 연결·해제, OAuth 클라이언트·동의 관리)는 `auth.ts`의 `disabledPaths`로 닫았다. 프로필과 MCP 연결 해제는 자체 서비스로만 바꾼다. `/api/auth`의 요청 본문은 64KiB를 넘을 수 없다.
- MCP 리소스 행(`oauth_resource`)은 Better Auth가 처음 불릴 때 만든다. 빈 DB에 첫 요청이 동시에 와도 행은 하나이고 요청은 실패하지 않는다.

### 최고관리자의 2차 인증

최고관리자는 소셜 로그인만으로는 아무 권한이 없다. 로그인마다 `/auth/second-factor`에서 패스키나 인증 앱 코드로 한 번 더
확인해야 한다(`lib/server/second-factor/`).

- **막는 자리는 `getUserRole` 하나다.** 최고관리자의 세션이 확인을 마치기 전(`session.secondFactorAt`이 비어 있음)에는
  `UNVERIFIED`를 돌려준다. 화면, 서버 액션, `/api/admin/*`이 모두 이 값으로 판단한다. 저장된 역할만 보는 `readUserRole`은
  MCP와 인증 훅만 쓴다. 웹 코드에서 쓰면 확인을 건너뛰게 된다.
- 기기가 본인 확인(지문·얼굴·PIN)을 한 패스키 로그인은 그것으로 두 가지를 확인한 것이라 다시 묻지 않는다.
- **위험한 동작은 매번 다시 확인한다**(`requireStepUp`): 회원 삭제, 역할 변경, 남의 이메일 변경, 기수 삭제, 패스키 추가·삭제,
  인증 앱 설정·해제, MCP 요청 확정. 확인은 세션·동작·대상·값(`purpose.ts`)에 묶이고 2분 안에 한 번만 쓰인다. 서비스가
  `SECOND_FACTOR_REQUIRED`와 `purpose`를 돌려주면 `DataForm`이 확인 창을 띄우고 같은 내용을 다시 제출한다.
- Better Auth가 직접 받는 경로(패스키 추가·삭제, OAuth 동의·코드 발급)는 `auth.ts`의 훅이 막는다(`auth-hooks.ts`). 훅에서 세션을
  읽지 못하면 거절한다. Better Auth는 DB 오류도 "로그인하지 않음"으로 돌려주므로, 통과시키면 조회 한 번이 실패한 사이 확인이 빠진다.
- 인증 앱 비밀키는 `BETTER_AUTH_SECRET`으로 암호화해 `totp_factor`에 둔다. **이 값을 바꾸면 저장된 비밀키를 풀 수 없어** 인증 앱을
  다시 등록해야 한다. 패스키와 복구 코드는 계속 쓸 수 있다. 코드는 한 번만 쓰인다.
- 코드를 10번 틀릴 때마다 15분, 30분, 1시간… 하루까지 두 배로 막고, 맞는 코드가 나와야 횟수가 0으로 돌아간다. 복구 코드와 패스키는
  막힌 동안에도 받는다. 소셜 로그인을 훔친 사람이 일부러 틀려 인증 앱을 막아 둘 수 있기 때문이다.
- 본인 확인(지문·얼굴·PIN)을 한 적이 없는 패스키(`authenticator.userVerifiedAt`이 비어 있음)는 수단으로 세지 않는다. 이 기능 전에
  등록한 패스키는 그 패스키로 한 번 로그인하면 센다.
- 최고관리자의 마지막 수단은 지울 수 없고, 수단이 없는 사람은 최고관리자로 임명할 수 없다. 다른 수단이 남는지 보는 일과 지우는 일은 한
  문장으로 해서, 두 탭에서 동시에 지워도 하나는 남는다. 그래서 최고관리자의 패스키는 Better Auth가 아니라 훅이 직접 지운다.
- LEAD 이하는 확인 없이 수단을 더할 수 있으므로, 임명하기 전에 편집 화면에 나오는 수단을 본인이 모두 등록했는지 물어본다. 소셜 로그인을
  훔친 사람이 미리 넣어 둔 수단도 임명하는 순간 그대로 2차 인증이 된다.

**첫 최고관리자**는 화면에서 임명할 사람이 없으므로 운영자가 DB에서 정한다. 새 Worker를 배포한 뒤, 그 사람이 프로필에서 패스키나
인증 앱을 등록하고(이미 있던 패스키면 그것으로 한 번 로그인하고) 목록에 모르는 수단이 없는지 확인한 다음 실행한다. 쓸 수 있는 수단이
없으면 로그인할 수 없으므로 아래 SQL은 아무것도 바꾸지 않는다.

```sql
UPDATE "user" SET "isSuperAdmin" = 1, "role" = 'LEAD'
WHERE "email" = '<이메일>'
  AND ("id" IN (SELECT "userId" FROM "authenticator" WHERE "userVerifiedAt" IS NOT NULL) OR "id" IN (SELECT "userId" FROM "totp_factor"))
RETURNING "id", "name";
```

이 기능이 없는 옛 Worker로 되돌려야 하면 먼저 `isSuperAdmin`을 모두 0으로 내린다. 옛 Worker는 최고관리자 계정에도 확인 없이 패스키를
등록하게 하고, 그 패스키는 새 Worker에서도 통한다.

최고관리자는 LEAD 수에 넣지 않는다. LEAD가 한 명뿐이면 그 사람을 올리기 전에 다른 LEAD를 먼저 정한다.

**수단을 모두 잃어버렸을 때**는 다른 최고관리자가 그 사람을 LEAD로 내리고, 본인이 프로필에서 옛 수단을 지우고 새로 등록한 뒤 다시 올린다. 최고관리자가 한 명뿐이었으면
본인인지 확인한 뒤 `UPDATE "user" SET "isSuperAdmin" = 0 WHERE "email" = '<이메일>'`로 내리고 같은 순서로 다시 정한다.

## 2. 역할

새로 가입한 사용자는 `UNVERIFIED`이며, 관리자가 가입 승인 화면(`/admin/members/accept`)에서 역할을 준다.

| 역할          | 할 수 있는 일(요약)                                                                                                     |
| ------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `SUPER_ADMIN` | LEAD의 모든 작업. 다른 LEAD의 역할 변경·삭제·이메일 변경, 최고관리자 임명. [2차 인증](#최고관리자의-2차-인증) 필수      |
| `LEAD`        | 모든 작업. 모든 기수 접근. 역할 변경(LEAD 임명, 자신을 내리는 것 포함), 기수 관리. 다른 LEAD와 최고관리자는 못 건드린다 |
| `CORE`        | 멤버·파트·세션·프로젝트 운영(생성·수정), 세션·프로젝트 삭제, 공개 캐시 새로고침. 자신이 속한 기수만                     |
| `MEMBER`      | 세션·프로젝트 조회, 프로젝트 생성, 본인 프로젝트·프로필 수정, 세션 참가 신청                                            |
| `ALUMNUS`     | 조회, 본인 프로필 수정, 세션 참가 신청                                                                                  |
| `UNVERIFIED`  | 아무것도 못 한다. 관리자 화면은 403, MCP 연결 불가                                                                      |

최고관리자는 `users.role`이 아니라 `users.isSuperAdmin`으로 저장한다(`role`은 `LEAD`). SQLite는 `role`의 CHECK를 바꾸려면 표를
다시 만들어야 하고, 그러면 외래 키가 계정과 소속을 함께 지우기 때문이다. 코드는 두 열을 합친 `effectiveRole`·`roleOf`로 읽고
`storedRole`로 쓴다. 이 열을 모르는 예전 버전으로 되돌리면 최고관리자는 LEAD로 동작한다.

역할은 요청마다 DB에서 읽는다(`getUserRole`, 요청 단위 캐시). 역할을 바꾸거나 계정을
지우면 웹과 MCP 모두 바로 반영된다.

## 3. 권한 표 (`lib/server/permission/policy.ts`)

모든 권한 판단의 기준은 **역할 × 작업(get/post/put/delete) × 리소스** 표 하나다. 소유자·기수 범위 조건도
표의 규칙 값으로 선언한다.

| 규칙 값             | 뜻                                             |
| ------------------- | ---------------------------------------------- |
| `true`              | 항상 허용                                      |
| `'own'`             | 요청자가 데이터 소유자(작성자·본인)일 때만     |
| `'generation'`      | 대상이 요청자가 속한 기수의 데이터일 때만      |
| `'ownOrGeneration'` | 소유자이거나, 요청자가 속한 기수의 데이터일 때 |

- 표에 없는 조합은 거부한다.
- **조건에 필요한 사실이 없으면 거부한다(fail closed).** 기수 범위 규칙을 기수 정보 없이 평가하면 통과할 수 없다.
  서비스가 기수 확인을 빠뜨려도 권한이 열리지 않고 닫힌다.
- LEAD와 최고관리자(`isLeadOrAbove`)만 데이터 리소스가 `true`다. 둘은 표에서 같고, 차이는 아래의 멤버 규칙에만 있다. 그래서 "LEAD가 아니면 자신이 속한 기수만 다룬다"가 표에 그대로 보인다.
- 리소스 종류
  - 데이터: `members`, `membersRole`, `projects`, `sessions`, `generations`, `parts`, `publicCache`
  - 화면: `adminPage`, `membersPage`, `profilePage`, `projectsPage`, `sessionsPage`, `generationsPage`, `partsPage`

### 표를 쓰는 진입점

| 진입점                                                                | 쓰는 곳                 | 확인하는 것                                                     |
| --------------------------------------------------------------------- | ----------------------- | --------------------------------------------------------------- |
| `authorizeAccess(actor, action, resource, { ownerId, generationId })` | 서비스(웹·MCP 공통)     | 스코프 → 규칙 → 소유자 → 기수. **데이터 접근의 최종 판정**      |
| `authorizeRole(actor, action, resource)`                              | 서비스, 대상을 읽기 전  | 스코프와 "역할상 가능한 작업인지"만. ID 존재 여부 노출을 막는다 |
| `authorize(actor, action, resource, ownerId?)`                        | 서비스                  | 기수 조건이 없는 규칙(`true`, `'own'`)                          |
| `hasPermission` / `requirePermission` / `requireOwnPermission`        | 버튼·메뉴·레이아웃 가드 | 역할과 소유자. 기수는 "소속 기수라면"으로 가정한다(노출 제어용) |
| `getAdminNavigationItems`                                             | 메뉴 목록               | 화면 리소스 `get`                                               |

서비스는 대상을 읽기 전에 `authorizeRole`로 거르고, 대상을 읽은 뒤 `authorizeAccess`로 판정한다.
`authorizeAccess`는 규칙이 소유자·무조건으로 이미 충족되면 기수를 조회하지 않고, 기수가 필요한데 넘기지 않았거나
접근할 수 없는 기수면 거부한다(`lib/server/services/admin/authorize-access.ts`).

### 표로 표현하지 않는 규칙 (`lib/server/services/admin/authorize.ts`)

| 규칙                                                                                                                                                                   | 함수                                                       |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| CORE는 MEMBER·ALUMNUS·UNVERIFIED만 수정할 수 있다(대상 역할 제한)                                                                                                      | `canEditMember` + `authorizeMemberEdit`(members 서비스)    |
| LEAD는 남을 LEAD로 올리고 자신을 내릴 수 있지만 다른 LEAD는 못 내리고 못 지운다. LEAD와 최고관리자는 각각 한 명 이상 남는다. 최고관리자는 스스로 내리거나 지울 수 없다 | `member-rules.ts`(웹·MCP·확정 화면 공통)                   |
| 다른 사람의 이메일은 LEAD만 바꾼다(이메일로 계정을 연결하므로). 다른 LEAD의 이메일은 최고관리자만 바꾼다. MCP로는 누구의 이메일도 바꿀 수 없다                         | `canChangeMemberEmail`                                     |
| 본인이 바꾼 이메일은 새 주소로 보낸 링크를 확인한 뒤에만 반영한다. LEAD가 웹에서 바꾼 주소만 바로 반영한다(확인됨)                                                     | `mayChangeEmailWithoutConfirmation`                        |
| 이메일은 요청자가 폼에서 실제로 고쳤을 때만 바뀐다. 입력에 이메일이 없으면 건드리지 않는다                                                                             | `resolveEmailChange`                                       |
| 관리자 화면의 연락처(이메일·전화·학번)는 본인, LEAD, 같은 기수 멤버에게만 보인다. 이메일은 공개 멤버 페이지에도 나온다                                                 | `sharesGenerationWith`                                     |
| LEAD가 아니면 자신과 기수를 공유하거나 아직 기수가 없는 승인된 멤버만 파트에 넣는다                                                                                    | `canNonLeadAddToPart` + `approveMemberships`(parts 서비스) |

세션 상세는 정책 표의 `sessionsPage`만으로 열리지 않는다. `getViewableSession`(sessions 서비스)이 작성자, 참가자,
그 기수에 접근할 수 있는 사람에게만 전체(참가자 명단 포함)를 주고, 다른 기수의 세션은 신청이 열려 있고 끝나지 않았을 때
신청에 필요한 정보만 준다. 그 밖에는 `FORBIDDEN`이다. 웹 상세·신청·수정 화면과 MCP `get_session`이 함께 쓴다.

기수 소속 판정은 `canAccessGeneration`·`loadAccessibleGenerations`가 맡고 `authorizeAccess`가 부른다. 멤버끼리
"같은 기수인지"는 `sharesGenerationWith`가 판정해 `authorizeAccess`의 `inGeneration`으로 넘긴다.

Better Auth는 **확인된** 이메일이 같은 소셜 계정을 기존 사용자에 자동으로 연결하고, `users.email`은 유일해야 한다.
프로필에서 적어 넣은 주소는 소유를 확인한 적이 없으므로 바로 쓰지 않는다. 바로 쓰면 아직 가입하지 않은 사람의
주소를 차지할 수 있고, 저장이 실패하는지로 그 주소가 가입돼 있는지도 알아낼 수 있다.

LEAD가 아닌 사람이 웹에서 자기 이메일을 바꾸면(`updateMyProfile`, `updateMember`의 본인 기록) 나머지 필드만 저장하고
새 주소로 확인 메일을 보낸다(`lib/server/services/admin/email-change.ts`).

- 요청: 새 주소가 이미 다른 계정의 것이어도 응답, 화면 안내, DB에 남는 행, 요청 중에 실행하는 쿼리가 같다. 중복
  확인과 메일 발송은 응답 뒤(`runAfterResponse`)에 하고, 이미 쓰는 주소면 메일만 보내지 않는다. 한 사람이 24시간에
  5번까지 요청할 수 있고(공유 제한), 넘으면 주소와 무관하게 `RATE_LIMITED`로 아무것도 저장하지 않는다.
- 대기 행: `verification` 테이블에 사용자당 한 행(`id`와 `identifier`가 `email-change:<userId>`)이며 새 요청이 예전
  것을 덮어쓴다. 값은 새 주소와 토큰(32바이트 난수)의 SHA-256 해시이고 1시간 뒤 만료된다. Better Auth가 같은 테이블을
  쓰지만 식별자가 겹치지 않고, 만료된 행은 Better Auth의 주기적 정리가 함께 지운다. LEAD가 주소를 직접 바꾸거나 계정을
  지우면 대기 행도 지운다. 로그인을 거쳐 돌아오는 동안에는 소셜 로그인 state에 토큰 원문이 잠깐 저장된다(최대 10분).
- 확인: 메일의 링크(`/auth/email-change?token=…`)는 화면만 연다. 메일 보안 장비가 링크를 미리 열기 때문에 GET은
  토큰을 확인하지도 않는다. 로그인하지 않았으면 로그인 화면을 거쳐 같은 화면으로 돌아온다(`email_change` 쿼리는
  토큰 모양일 때만 받는다). 로그인한 지 하루가 넘었으면 다시 로그인하게 한다(패스키 등록과 같은 기준. 오래된 세션을
  훔친 사람이 주소를 바꿔 계정을 차지하지 못하게 한다). 요청한 **본인의 웹 세션**에서 버튼을 눌러야 `confirmEmailChange`가 `email`을 바꾸고
  `emailVerified`를 `true`로 하고 대기 행을 지운 뒤 멤버 공개 캐시를 무효화한다. 토큰만으로는 쓸 수 없으므로 링크가
  새어 나가도 남이 적용할 수 없다.
- 실패: 틀린 토큰, 만료, 재사용, 다른 사용자, 그사이 다른 계정이 쓴 주소(유일 제약)는 하나의 같은 문구로 답한다.
- 알림: 주소가 바뀌면 응답 뒤에 **예전 주소**로 안내 메일을 보낸다(새 주소는 첫 글자만 남기고 가린다). 확인된
  주소에는 소셜 계정이 자동으로 연결되므로, 세션을 훔친 사람이 주소를 바꿔 계정을 차지하면 주인이 알 수 있어야
  한다. 확인 표시나 가입일과 무관하게 보내고, 발송이 실패해도 변경은 되돌리지 않고 로그에 남긴다.
- Better Auth의 `user.changeEmail`·`emailVerification`은 켜지 않는다. 켜면 인증 없는
  `/send-verification-email`이 열린다.

LEAD가 웹에서 바꾼 주소(본인·남)는 바로 반영하고 확인된 것으로 둔다(계정 복구 절차). 다른 소셜 계정을 급히
연결해야 하거나 확인 메일을 받을 수 없으면 LEAD가 주소를 바꿔 준다.

세션 알림 메일(`sessions/notifications.ts`)은 `emailVerified`가 `true`인 주소에만 보낸다. 세션 이름처럼 작성자가
고른 글이 실리기 때문이다. 2026-12-26(UTC) 전에 만든 계정은 예외로 계속 보낸다. Auth.js 시절 가입은 확인 표시가
비어 있기 때문이다(`drizzle/postgres-archive/0030`). 계정 자동 연결이 이 값을 믿으므로 `emailVerified`를 일괄로 `true`로 바꾸지 않는다.

파트 소속(`users_to_parts`)은 `sharesGenerationWith`의 근거라서 연락처 공개와 CORE의 수정 범위를 정한다. 그래서
소속을 쓰는 경로는 parts 서비스의 `approveMemberships` 하나를 거친다. UNVERIFIED나 없는 계정은 누구도 넣을 수 없고,
LEAD가 아닌 사람은 자신과 접근 가능한 기수를 공유하거나 아직 어느 기수에도 속하지 않은 멤버만 새로 넣을 수 있다.
이미 그 파트에 있는 사람은 유지할 수 있다. 다른 기수의 멤버를 넣어야 하면 LEAD가 한다.
구성원 목록은 통째로 바뀌므로 요청자가 본 뒤에 파트가 바뀌었는지를 저장하는 배치 안에서 다시 확인하고, 바뀌었으면 `CONFLICT`로 거절한다
(폼과 MCP `update_part`가 보내는 `version`. MCP는 구성원 목록을 보낼 때 `get_part`가 준 값을 꼭 함께 보낸다). 그사이에 뺀 사람이 오래된 목록과 함께 다시 들어가지 않는다. 요청자의 기수 접근도
같은 배치 안에서 다시 확인한다.

이메일 변경은 계정을 넘겨주는 일이라 MCP 스코프로 위임하지 않는다. `gyms:write` 토큰이 LEAD의 주소를 바꿀 수 있으면
그 주소로 소셜 로그인해 스코프 제한이 없는 LEAD 웹 세션을 얻기 때문이다. MCP 도구는 `email` 입력을 받지 않고,
서비스(`resolveEmailChange`)도 `actor.via`가 `mcp`면 거부한다.

웹 수정 폼은 그려질 때의 주소를 `renderedEmail`로 함께 보낸다. 저장 시점의 주소가 그것과 다르면(폼을 연 뒤 멤버가
자기 주소를 바꾼 경우 등) `CONFLICT`로 거부한다. 그래서 LEAD가 손대지 않은 주소가 "LEAD가 바꾼 확인된 주소"로
저장되지 않는다.

## 4. 행위자(Actor)와 서비스 결과

서비스는 쿠키·헤더를 읽지 않고, 호출하는 쪽이 만든 `Actor`를 받는다(`lib/server/services/admin/types.ts`).

```ts
type Actor = {
  userId: string
  role: Role
  scopes: Scope[] | 'session' // 웹 세션은 스코프 제한 없음
  via: 'web' | 'mcp'
  clientId?: string // MCP OAuth 클라이언트
  sessionId?: string // 웹 로그인 세션. 2차 인증 확인을 이 세션에 묶는다
}
```

- 웹: `getWebActor()`가 로그인 세션과 역할로 만든다(`runAdminFormAction`이 호출).
- MCP: `actorFromClaims()`가 JWT 클레임과 DB 역할로 만든다.

`authorize`·`authorizeRole`·`authorizeAccess`는 모두 다음 두 가지를 본다(`authorizeAccess`는 여기에 소유자·기수 조건을 더한다).

1. **스코프**: `requiredScopeFor(action, resource)`: 조회는 `gyms:read`, 쓰기는 `gyms:write`, 삭제·역할 변경은 `gyms:admin`. 웹 세션은 통과.
2. **역할**: 위 권한 표.

서비스는 `ServiceResult<T>`(`{ ok: true, data }` 또는 `{ ok: false, code, message, fieldErrors? }`)를 돌려준다.
실패 코드는 `UNAUTHORIZED`, `FORBIDDEN`, `SECOND_FACTOR_REQUIRED`, `NOT_FOUND`, `VALIDATION`, `CONFLICT`, `RATE_LIMITED`, `INTERNAL`이다.

## 5. 기수 범위 (generation scope)

관리자 화면은 "지금 어느 기수를 보고 있는지"를 쿠키(`admin-generation-scope`)로 기억한다.

- LEAD만 "전체 기수(`all`)"를 고를 수 있다. 그 외는 자신이 속한 기수 중 하나.
- 쿠키 값이 없거나 권한 밖이면 접근 가능한 가장 최근 기수로 대신한다.
- 접근할 수 있는 기수가 없으면(승인만 되고 아직 파트에 들어가지 않은 사람 등) 범위는 `null`이다. `null`은 "접근 없음"이라
  목록 조회(`getMembers`·`getParts`·`getProjects`·`getSessions`)는 빈 목록을 돌려준다. 걸러지지 않은 전체 조회는
  `{ kind: 'all' }`을 명시해야만 된다. 전체 멤버가 필요한 선택기는 `getProjectMemberOptions`처럼 이름이 분명한 조회를 쓴다.
- 이 규칙은 `resolveScopeFromOptions`(`lib/server/admin-generation-scope.ts`) 하나에 있고, 웹(쿠키)과 MCP(도구 인자)가 함께 쓴다.
- 목록 화면은 범위로 걸러서 보여 주고, 생성 화면은 특정 기수를 골라야 열린다(`requireCreationScope`).
- 상세·수정 화면에서 항목의 기수와 선택한 범위가 다르면 경고(`AdminGenerationScopeMismatchNotice`)를 띄운다.

## 6. 화면별 가드 구성

```text
app/(admin)/admin/layout.tsx       로그인 확인(없으면 /auth/sign-in), 최고관리자의 2차 인증 확인, UNVERIFIED면 403
app/(admin)/admin/<리소스>/layout.tsx         화면 리소스 get (예: membersPage)
app/(admin)/admin/<리소스>/create/layout.tsx  데이터 리소스 post
app/(admin)/admin/<리소스>/[id]/edit/layout.tsx 데이터 리소스 put (소유자 규칙이 있으면 소유자 id 전달)
page.tsx, generateMetadata         레이아웃과 같은 권한을 데이터를 읽기 전에 다시 확인 + 세밀한 규칙(기수 접근, 대상 역할)
데이터를 읽는 서버 컴포넌트        requirePermission으로 시작(예: members-table.tsx)
서비스                              같은 판단을 다시 한다 (화면 가드는 노출 제어일 뿐)
```

권한만 확인하는 레이아웃은 `permissionLayout(action, resource)`, 동적 `[id]` 구간을 요청 시점 렌더링으로 고정하는
레이아웃은 `requestTimeLayout()`(`lib/server/permission/permission-layout.tsx`)으로 한 줄에 선언한다. `[id]` 아래 수정
레이아웃은 `connection()`을 다시 부르지 않는다.

**레이아웃 가드만으로는 페이지를 막지 못한다.** Next는 레이아웃과 페이지를 나란히 렌더링하므로 레이아웃이
`redirect()`·`forbidden()`을 던져도 페이지는 데이터를 읽고 응답에 실린다. 그래서 `app/(admin)/admin` 아래의 모든
`page.tsx`와 `generateMetadata`는 첫 줄에서 `requirePermission`(본인 데이터는 `requireOwnPermission`)을 부른다.
빠뜨리거나 레이아웃보다 느슨하면 `tests/app/admin/page-guards.test.ts`가 실패한다.

화면 가드는 사용자 경험을 위한 것이고, **최종 권한 검사는 항상 서비스가 한다**. 버튼을 숨겼다고 안전한 것이 아니다.

## 7. MCP OAuth

Better Auth의 `jwt()` + `@better-auth/mcp` + `@better-auth/cimd` 플러그인으로 OAuth 2.1 인가 서버가 된다.

- 액세스 토큰: JWT, `/api/mcp`에만 쓸 수 있게 audience가 묶여 있다. 수명 1시간(`gyms:admin` 포함 시 15분).
- 리프레시 토큰: 30일.
- 클라이언트 등록: 동적 등록(DCR) 또는 CIMD(클라이언트 id가 메타데이터 URL). DCR은 before 훅에서 redirect 호스트, back-channel logout, 필드 크기를 검사한다.
  CIMD 문서를 받는 횟수는 모두가 나눠 쓰므로, 멤버가 승인한 적 없는 클라이언트는 그 일부만 쓴다(`lib/mcp/client-discovery.ts`).
- 동의 화면: `/auth/mcp-consent`: 역할로 실제 쓸 수 있는 스코프만 체크박스로 보여 준다(`gyms:admin`은 꺼진 채로 시작). 동의는 redirect 대상에 묶인다.

자세한 흐름과 도구 목록은 [`mcp.md`](./mcp.md).
