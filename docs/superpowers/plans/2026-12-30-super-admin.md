# 최고관리자와 2차 인증 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** LEAD 위에 최고관리자를 두고, 그 권한은 로그인할 때와 위험한 동작마다 패스키나 인증 앱 코드로 확인한다.

**Architecture:** `user.isSuperAdmin` 열이 켜지면 코드에서 역할이 `SUPER_ADMIN`이 된다(저장된 `role`은 `LEAD`). 로그인 세션 행에 2차 인증 시각을 두고, 확인 전 세션의 역할은 `UNVERIFIED`로 읽힌다. 위험한 동작은 서비스가 한 번 쓰는 확인(grant)을 지우면서 실행하고, 없으면 `SECOND_FACTOR_REQUIRED`와 목적(purpose)을 돌려줘 폼이 확인 창을 띄우고 다시 제출한다.

**Tech Stack:** Next(vinext) on Workers, D1 + Drizzle, Better Auth 1.7, `@simplewebauthn/server`·`browser` 13.3, `@better-auth/utils/otp`, `qrcode-generator` 2.0.4, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-30-super-admin-design.md`

## Global Constraints

- 마이그레이션은 `ALTER TABLE … ADD`와 `CREATE TABLE`만 쓴다. `DROP TABLE`이 나오면 멈춘다(운영 데이터가 cascade로 지워진다).
- 원격 D1, 운영·미리보기 배포, `cf` 명령을 실행하지 않는다.
- 권한은 서비스가 판정한다. 필요한 사실이 없으면 거부한다.
- 새 직접 의존성은 이미 lockfile에 있는 버전만 쓴다: `@simplewebauthn/server`, `@simplewebauthn/browser`, `@better-auth/utils`, `qrcode-generator`.
- LEAD 이하 역할과 기존 패스키 로그인의 동작은 바뀌지 않는다(LEAD의 다른 LEAD 강등·삭제·이메일 변경만 막힌다).
- 확인(grant)은 세션·목적마다 하나, 2분, 한 번. 패스키 challenge는 5분, 한 번.
- 주석과 문서는 이 저장소처럼 한국어로 짧게 쓴다. 사용자 문구는 `ko.ts`·`en.ts` 양쪽에 넣는다. 서비스 오류 문구는 영어다.
- 화면 표시 이름은 `SUPER ADMIN`이다.

## Review Focus

1. 2차 인증 전의 최고관리자 세션이 화면을 거치지 않고 서버 액션·관리자 API를 부른다 → 403, 아무것도 바뀌지 않는다. (Task 4)
2. 마지막 두 LEAD가 동시에 내려온다 → 한 명은 실패하고 LEAD가 1명 남는다. (Task 2)
3. 회원 A 삭제로 받은 확인을 회원 B 삭제나 다른 역할 값에 쓴다 → 거부하고 다시 묻는다. (Task 4)
4. 로그인에 쓴 인증 앱 코드를 30초 안에 삭제 확인에 다시 넣는다 → 거부하고 다음 코드를 기다리라고 알린다. (Task 3)
5. 막 임명된 최고관리자가 전에 연결한 AI 도구로 LEAD를 강등한다 → LEAD 권한이라 거부된다. (Task 2)

---

### Task 1: 데이터와 역할 타입

**Files:** Modify `db/schema/users.ts`, `db/schema/auth-sessions.ts`, `lib/server/permission/policy.ts`, `lib/server/fetcher/admin/{get-user-role,get-member,get-members}.ts`, `lib/mcp/actor.ts`, `role === 'LEAD'`를 쓰는 모든 서버 파일, `tests/helpers/auth-test-db.ts`. Create `db/schema/totp-factors.ts`, `drizzle/0001_*.sql`. Test `tests/db/super-admin-migration.test.ts`, `tests/lib/server/permission/policy.test.ts`, `tests/lib/mcp/actor.test.ts`.

**Produces:**

```ts
// db/schema/users.ts
export type StoredRole = (typeof roleEnum.enumValues)[number]
export type Role = StoredRole | 'SUPER_ADMIN'
users.isSuperAdmin // integer boolean, default false, not null
export const effectiveRole: SQL<Role> // case when isSuperAdmin then 'SUPER_ADMIN' else role end
// db/schema/auth-sessions.ts
authSessions.secondFactorAt // timestamp, nullable
// db/schema/totp-factors.ts  표 이름 totp_factor
totpFactors: {
  ;(userId /* PK, FK cascade */,
    secret,
    recoveryCodes /* JSON 문자열, SHA-256 hex 배열 */,
    confirmedAt /* not null. 설정 중인 비밀키는 verification에 둔다 */,
    lastStep /* default 0 */,
    failedCount /* default 0 */,
    lockedUntil,
    createdAt)
}
// lib/server/permission/policy.ts
export function isLeadOrAbove(role: Role): boolean
// lib/server/fetcher/admin/get-user-role.ts
export async function readUserRole(userId: string): Promise<Role> // 캐시·세션 판단 없음
export const getUserRole: (userId?: string) => Promise<Role> // 웹 전용(Task 4에서 세션 판단 추가)
// lib/mcp/actor.ts: SUPER_ADMIN은 role 'LEAD'인 Actor가 된다
export function mcpRole(role: Role): StoredRole
```

- [ ] 실패하는 테스트: `SUPER_ADMIN` 정책이 `LEAD`와 같다, `isLeadOrAbove`가 두 역할에만 참, 최고관리자의 MCP Actor는 `role: 'LEAD'`, 0000까지 적용하고 계정·파트 소속을 넣은 DB에 0001을 얹어도 행 수가 같고 `isSuperAdmin`은 모두 0.
- [ ] 스키마 수정 → `pnpm db:generate --name super_admin` → 생성된 SQL에 `DROP`이 없는지 확인 → 구현 → 해당 테스트와 `pnpm test:types` 통과 → 커밋.

### Task 2: 멤버 관리 규칙

**Files:** Create `lib/server/services/admin/member-rules.ts`. Modify `authorize.ts`, `members.ts`, `lib/mcp/confirmations.ts`, `lib/mcp/tools/members.ts`, `lib/validations/member.ts`. Test `tests/lib/server/services/member-rules.test.ts`(실제 D1), `members.test.ts`, `authorize.test.ts`.

**Produces:**

```ts
type Target = { id: string; role: Role }
export function refuseRoleChange(actor: Actor, target: Target, next: Role): ServiceFailure | null
export function refuseMemberDelete(actor: Actor, target: Target): ServiceFailure | null
/** 이 대상이 LEAD(또는 최고관리자)에서 빠져도 다른 LEAD(최고관리자)가 남는지. batch의 guard에 넣는다. */
export function anotherRemains(target: Target, next: Role | null): SQL | null
canEditMember(actor, target)                       // 최고관리자 대상은 본인·최고관리자만
canChangeMemberEmail(actor, target: Target)        // 다른 LEAD·최고관리자의 주소는 최고관리자만
```

- [ ] 실패하는 테스트(표의 모든 칸): LEAD가 MEMBER를 LEAD로 → 허용. LEAD가 다른 LEAD를 CORE로·삭제·이메일 변경 → FORBIDDEN. LEAD가 자신을 CORE로, 다른 LEAD 있음 → 허용 / 없음 → CONFLICT. LEAD가 최고관리자를 수정·강등·삭제 → FORBIDDEN. LEAD가 SUPER_ADMIN 임명 → FORBIDDEN. 최고관리자가 마지막 LEAD를 강등·삭제·승격 → CONFLICT. 최고관리자가 자신을 강등·삭제 → CONFLICT. 2차 인증 수단이 없는 대상 임명 → CONFLICT. MCP로 SUPER_ADMIN 지정 → 입력 검증 실패. `interleave`로 두 LEAD가 동시에 내려옴 → 한쪽 CONFLICT, LEAD 1명. 세션·프로젝트를 쓴 회원 삭제 → 성공하고 작성자가 삭제한 사람으로 바뀜.
- [ ] 구현: 역할 쓰기는 `updateMember`·`updateMemberRole`·`approveMember`가 모두 하나의 함수로 한다. `SUPER_ADMIN`은 `{ role: 'LEAD', isSuperAdmin: true }`, 나머지는 `{ role, isSuperAdmin: false }`로 저장한다. 삭제는 guard → sessions·projects·announcements의 작성자 이전 → 삭제를 한 batch로 한다. 확정 전 확인(`confirmations.ts`)도 같은 규칙 함수를 쓴다.
- [ ] 테스트 통과 → 커밋.

### Task 3: 2차 인증 핵심

**Files:** Create `lib/server/second-factor/{purpose,store,passkey,totp,index}.ts`. Test `tests/lib/server/second-factor/*.test.ts`(실제 D1). `package.json`에 직접 의존성 추가.

**Produces:**

```ts
// purpose.ts (순수, 클라이언트에서도 안전)
export const SIGN_IN = 'sign-in'
export const purposes = {
  deleteMember(id), updateMember(id, { role?: Role; email?: string }), changeRole(id, role),
  deleteGeneration(id: number), addPasskey(), deletePasskey(id), setTotp(), removeTotp(), confirmMcpRequest(id),
} // 모두 string. 값은 JSON.stringify한 배열이라 구분자를 섞어 다른 목적을 만들 수 없다.
// store.ts: verification 표. 행 id = `second-factor:<challenge|grant>:<sessionId>:<sha256(purpose)>`
export async function saveChallenge(sessionId, purpose, challenge): Promise<void>
export async function takeChallenge(sessionId, purpose): Promise<string | null>  // DELETE … RETURNING
export async function saveGrant(sessionId, purpose): Promise<void>
export async function takeGrant(sessionId, purpose): Promise<boolean>
// passkey.ts
export async function passkeyOptions(session: LoginSession, purpose): Promise<PublicKeyCredentialRequestOptionsJSON | null>
export async function verifyPasskey(session, purpose, response: unknown): Promise<boolean> // requireUserVerification: true, 본인 자격 증명만, counter 갱신
// totp.ts
export async function beginTotpSetup(userId, account: string): Promise<{ secret: string; uri: string }>
export async function finishTotpSetup(userId, code): Promise<{ recoveryCodes: string[] } | null>
export async function verifyCode(userId, code: string): Promise<'ok' | 'wrong' | 'used' | 'locked'>
export async function removeTotp(userId): Promise<void>
// index.ts
export type LoginSession = { id: string; userId: string }
export async function secondFactorMethods(userId): Promise<{ passkeys: number; totp: boolean }>
export async function hasSecondFactor(userId): Promise<boolean>
export async function isSessionVerified(sessionId): Promise<boolean>
export async function recordSecondFactor(session, purpose): Promise<void>  // SIGN_IN이면 secondFactorAt, 아니면 grant
export async function requireStepUp(actor: Actor, purpose: string): Promise<ServiceResult<void>>
```

- [ ] 실패하는 테스트: 확인 한 번은 한 번만 쓰임, 다른 세션·다른 목적·만료는 거부, 패스키 응답은 UV 없음·남의 자격 증명·다른 목적의 challenge·재사용 거부(가상 인증기로 서명한 실제 응답), 인증 앱은 앞뒤 한 칸 허용·같은 코드 재사용은 `used`·10번 연속 실패 뒤 `locked`·15분 뒤 풀림, 설정 중인 비밀키는 수단으로 세지 않음, 복구 코드는 한 번만, 비밀키·복구 코드 원문이 DB에 없음.
- [ ] 구현: 비밀키는 `better-auth/crypto`의 `symmetricEncrypt`(키 `BETTER_AUTH_SECRET`), 코드는 `createOTP(secret).hotp(step)`을 step-1..step+1에서 비교. 시도 횟수는 비교하기 전에 한 문장으로 올리고, 성공은 `lastStep < step`일 때만 쓴다. 복구 코드는 `xxxx-xxxx-xxxx-xxxx`(base32 소문자) 10개.
- [ ] 테스트 통과 → 커밋.

### Task 4: 강제 적용

**Files:** Modify `types.ts`(`ServiceErrorCode`에 `SECOND_FACTOR_REQUIRED`, `ServiceFailure.purpose?: string`, `Actor.sessionId?: string`), `web-actor.ts`, `get-user-role.ts`, `require-permission.ts`, `app/(admin)/admin/layout.tsx`, `mcp-consent/page.tsx`, `auth.ts`, `members.ts`, `generations.ts`, `lib/mcp/action-requests.ts`, `admin-form-action.ts`, 오류 코드를 HTTP·MCP로 바꾸는 곳. Create `lib/server/second-factor/auth-hooks.ts`. Test `tests/lib/server/second-factor/enforcement.test.ts`, `tests/app/api/auth-second-factor.test.ts`, `tests/app/admin/page-guards.test.ts`.

**Produces:** `AdminFormState = { error: string; secondFactor?: { purpose: string } }`, `isSecondFactorPending(): Promise<boolean>`(요청 캐시), 경로 `/auth/second-factor?next=<경로>`.

- [ ] 실패하는 테스트: 확인 전 최고관리자의 `getUserRole`은 `UNVERIFIED`이고 화면은 `/auth/second-factor`로 이동, 서버 액션·API는 403에 쓰기 없음. 패스키 로그인은 UV가 있을 때만 확인된 세션. 확인 전 `/oauth2/authorize`는 승인한 클라이언트라도 코드를 밖으로 보내지 않고 `/oauth2/consent`는 403. 최고관리자의 `/passkey/verify-registration`·`/passkey/delete-passkey`는 grant 없이 403(`code: SECOND_FACTOR_REQUIRED`), 마지막 수단 삭제는 거부. LEAD의 패스키 등록은 그대로. 서비스마다 grant 없이 실패·있으면 성공·두 번째는 실패, A의 grant로 B 거부. AI 요청 확정은 grant가 없으면 요청을 소모하지 않고, 실행은 LEAD 권한으로 한다.
- [ ] 구현: 거절 규칙(Task 2)을 먼저 보고 그다음 `requireStepUp`, 그다음 이미지 복사·쓰기. `updateMember`는 다른 사람의 역할이나 이메일이 실제로 바뀔 때만 요구한다.
- [ ] 테스트 통과 → 커밋.

### Task 5: 화면

**Files:** Create `app/(admin)/auth/second-factor/{page,actions,second-factor-form}.tsx`, `app/components/admin/second-factor-dialog.tsx`, `app/(admin)/admin/profile/{second-factor-settings.tsx,second-factor-actions.ts}`, `app/(admin)/admin/members/[memberId]/{delete-member.tsx,actions.ts}`. Modify `data-form.tsx`, `register-passkey-button.tsx`, `member-role-manager.tsx`, 회원 상세·수정 화면, 역할을 글자로 보이는 화면, `messages/{ko,en}.ts`, 개인정보처리방침.

- [ ] 서버 액션 `startPasskeyCheck(purpose)`, `finishPasskeyCheck(purpose, response)`, `submitCode(purpose, code)`: 로그인 세션만 요구한다(확인 전에도 부를 수 있어야 한다). 실패 이유는 `wrong | used | locked | failed`로만 알린다.
- [ ] `DataForm`: `state.secondFactor`가 오면 확인 창을 열고, 성공하면 같은 폼을 `requestSubmit()`한다. 닫으면 입력값을 그대로 둔다.
- [ ] `next`는 같은 사이트의 `/admin`, `/ko/admin`, `/en/admin` 아래, `/auth/mcp-consent?`, `/auth/email-change?`, `/api/auth/oauth2/authorize?`만 받는다. 테스트로 `//evil.com`, `/\evil.com`, `https:…`를 거부한다.
- [ ] 프로필: 등록한 패스키 목록(이름, 등록일, 삭제), 인증 앱 설정(QR과 글자 키 → 첫 코드 → 복구 코드 한 번 표시)·해제. LEAD 이하에게는 "최고관리자가 되면 로그인할 때 씁니다"라고 알린다.
- [ ] 역할 선택: 지금 사용자가 고를 수 있는 역할만 보인다. 회원 상세: 최고관리자에게만 삭제 버튼, 옮겨질 세션·프로젝트 수를 확인 문구에 넣는다.
- [ ] 컴포넌트 테스트(`tests/components/admin/`) → 통과 → 커밋.

### Task 6: 문서, e2e, 마무리

- [ ] `docs/architecture/auth-and-permissions.md`, `mcp.md`, `docs/development.md`, `scripts/seed-dev.ts`는 바꾸지 않는다(시드 계정은 로그인할 수 없어 최고관리자를 넣어도 쓸 수 없다). 첫 최고관리자 지정과 잠김 복구 SQL을 문서에 둔다.
- [ ] e2e `tests/e2e/super-admin.spec.ts`: 가상 인증기로 로그인 확인 → LEAD 삭제 → 확인 창 → 삭제됨, 인증 앱 코드로 같은 흐름, 확인 전 `/admin/members` 접근은 확인 화면으로 이동.
- [ ] 단위 테스트, 타입, 린트, 빌드, e2e, `node scripts/ci/check-migrations.mjs origin/main` 통과.
- [ ] 다른 작업자에게 브랜치 전체 리뷰(보안 중심)를 맡기고 지적을 처리한다.
