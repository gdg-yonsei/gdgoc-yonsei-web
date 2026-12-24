import type { Locale } from '@/lib/i18n'

/** 연결된 AI 도구 화면에서 클라이언트를 구분하는 문구. 이 화면에서만 쓴다. */
export const MCP_IDENTITY_MESSAGES = {
  en: {
    declared:
      'Name and address given by the client. GYMS has not verified them.',
    receivesAccessAt: 'Receives access at',
    metadataHost: 'Client ID host',
    clientId: 'Client ID',
    device: (address: string) => `An app on this device (${address})`,
    app: (scheme: string) =>
      `The app on this device that opens ${scheme} links`,
  },
  ko: {
    declared:
      '클라이언트가 알려 준 이름과 주소입니다. GYMS가 확인한 값이 아닙니다.',
    receivesAccessAt: '접근 권한을 받는 곳',
    metadataHost: '클라이언트 ID 호스트',
    clientId: '클라이언트 ID',
    device: (address: string) => `이 기기의 앱 (${address})`,
    app: (scheme: string) => `이 기기에서 ${scheme} 링크를 여는 앱`,
  },
} satisfies Record<Locale, unknown>

export type McpIdentityMessages = (typeof MCP_IDENTITY_MESSAGES)[Locale]
