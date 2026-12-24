import 'server-only'

export const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

function isHttpLoopback(uri: unknown): boolean {
  if (typeof uri !== 'string') return false
  try {
    const url = new URL(uri)
    return url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname)
  } catch {
    return false
  }
}

// application_type이 없고 redirect URI가 모두 HTTP 루프백이면 SEP-837에 따라 native로 채운다.
// 기본 web은 루프백 콜백을 거절하며 일부 MCP 클라이언트는 이 필드를 보내지 않는다.
export function withLoopbackApplicationType<T>(body: T): T {
  if (!body || typeof body !== 'object') return body
  const registration = body as Record<string, unknown>
  const redirectUris = registration.redirect_uris
  if (
    registration.application_type !== undefined ||
    !Array.isArray(redirectUris) ||
    redirectUris.length === 0 ||
    !redirectUris.every(isHttpLoopback)
  ) {
    return body
  }
  return { ...registration, application_type: 'native' } as T
}

const MAX_BODY_LENGTH = 16_384
const MAX_NAME_LENGTH = 200
const MAX_TEXT_LENGTH = 2048
const MAX_LIST_ENTRIES = 10
const NAME_FIELDS = ['client_name', 'software_id', 'software_version']
const TEXT_FIELDS = [
  'scope',
  'client_uri',
  'logo_uri',
  'tos_uri',
  'policy_uri',
  'jwks_uri',
]
const LIST_FIELDS = [
  'redirect_uris',
  'post_logout_redirect_uris',
  'contacts',
  'grant_types',
  'response_types',
  'resources',
]

export type RegistrationRejection = {
  error: 'invalid_redirect_uri' | 'invalid_client_metadata'
  description: string
}

function invalidMetadata(description: string): RegistrationRejection {
  return { error: 'invalid_client_metadata', description }
}

// 루프백이 아닌 https redirect URI의 호스트 이름. 루프백·커스텀 스킴은 기기 안의 앱으로 돌아간다.
function httpsHostnames(redirectUris: unknown[]): string[] {
  const hostnames = new Set<string>()
  for (const uri of redirectUris) {
    if (typeof uri !== 'string') continue
    try {
      const url = new URL(uri)
      if (url.protocol === 'https:' && !LOOPBACK_HOSTS.has(url.hostname)) {
        hostnames.add(url.hostname)
      }
    } catch {
      // URI 형식은 라이브러리가 검증한다.
    }
  }
  return [...hostnames]
}

// 익명 등록(DCR)에 적용하는 정책. 형식 검증은 라이브러리에 맡기고 통과하면 null이다.
// - 서로 관계없는 https 호스트를 함께 등록하면 한 호스트로 받은 동의가 다른 호스트에 쓰인다.
//   같은 사이트의 하위 도메인(vscode.dev와 insiders.vscode.dev)은 허용한다.
// - back-channel logout은 서버가 등록자가 정한 주소로 요청을 보내게 한다. MCP 클라이언트는 쓰지 않는다.
// - 길이·개수 상한은 등록 행이 무한정 커지는 것을 막는다.
export function registrationRejection(
  body: unknown
): RegistrationRejection | null {
  if (!body || typeof body !== 'object') return null
  const registration = body as Record<string, unknown>

  if (JSON.stringify(registration).length > MAX_BODY_LENGTH) {
    return invalidMetadata('client metadata is too large')
  }
  if (
    registration.backchannel_logout_uri !== undefined ||
    registration.backchannel_logout_session_required !== undefined
  ) {
    return invalidMetadata('back-channel logout is not supported')
  }
  for (const field of NAME_FIELDS) {
    const value = registration[field]
    if (typeof value === 'string' && value.length > MAX_NAME_LENGTH) {
      return invalidMetadata(`${field} is too long`)
    }
  }
  for (const field of TEXT_FIELDS) {
    const value = registration[field]
    if (typeof value === 'string' && value.length > MAX_TEXT_LENGTH) {
      return invalidMetadata(`${field} is too long`)
    }
  }
  for (const field of LIST_FIELDS) {
    const value = registration[field]
    if (!Array.isArray(value)) continue
    if (value.length > MAX_LIST_ENTRIES) {
      return invalidMetadata(`${field} has too many entries`)
    }
    if (
      value.some(
        (item) => typeof item === 'string' && item.length > MAX_TEXT_LENGTH
      )
    ) {
      return invalidMetadata(`${field} has an entry that is too long`)
    }
  }

  const redirectUris = registration.redirect_uris
  if (Array.isArray(redirectUris)) {
    const hostnames = httpsHostnames(redirectUris)
    const site = hostnames.reduce(
      (shortest, hostname) =>
        hostname.length < shortest.length ? hostname : shortest,
      hostnames[0] ?? ''
    )
    if (
      hostnames.some(
        (hostname) => hostname !== site && !hostname.endsWith(`.${site}`)
      )
    ) {
      return {
        error: 'invalid_redirect_uri',
        description: 'https redirect URIs must share one host',
      }
    }
  }
  return null
}
