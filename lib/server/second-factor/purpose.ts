// 2차 인증을 무엇에 쓰는지 나타내는 글자. 확인은 이 글자가 똑같은 동작에만 쓸 수 있으므로 대상과 값까지 담는다.
// 화면도 가져다 쓰므로 서버 전용 모듈을 import하지 않는다.
import type { Role } from '@/db/schema/users'

/** 로그인 확인. 나머지 목적은 모두 JSON 배열이라 이 값과 겹치지 않는다. */
export const SIGN_IN = 'sign-in'

// 이어 붙이지 않고 JSON 배열로 적는다. ID나 이메일에 구분자를 섞어 다른 목적을 만들 수 없다.
function purpose(...parts: (string | number | null)[]): string {
  return JSON.stringify(parts)
}

export const purposes = {
  deleteMember: (id: string) => purpose('delete-member', id),
  /** 바꾸지 않는 값은 넣지 않는다. */
  updateMember: (
    id: string,
    { role, email }: { role?: Role; email?: string }
  ) => purpose('update-member', id, role ?? null, email ?? null),
  changeRole: (id: string, role: Role) => purpose('change-role', id, role),
  deleteGeneration: (id: number) => purpose('delete-generation', id),
  addPasskey: () => purpose('add-passkey'),
  deletePasskey: (id: string) => purpose('delete-passkey', id),
  setTotp: () => purpose('set-totp'),
  removeTotp: () => purpose('remove-totp'),
  confirmMcpRequest: (id: string) => purpose('confirm-mcp-request', id),
}
