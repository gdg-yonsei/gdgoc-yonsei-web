import type { Locale } from '@/lib/i18n'

/** MCP 동의 화면 문구. 이 화면에서만 쓰므로 관리자 공용 사전과 따로 둔다. */
export const CONSENT_MESSAGES = {
  en: {
    title: 'Connect an app to GYMS',
    intro:
      'An app wants to use GYMS on your behalf through MCP. Allow it only if you started this connection yourself.',
    declaredName: 'The app calls itself',
    declaredNameNote:
      'GYMS has not verified this name. Any app can choose any name.',
    noName: 'No name given',
    destination: 'After you allow, you are sent to',
    destinationDevice: (address: string) =>
      `An app on this device (${address})`,
    destinationDeviceNote:
      'Any program running on this device can receive this connection.',
    destinationApp: (scheme: string) =>
      `The app on this device that opens ${scheme} links`,
    destinationAppNote:
      'This is not a website. Whichever app handles these links receives the connection.',
    metadataHost: 'App metadata was loaded from',
    registered:
      'This app registered itself without signing in. GYMS does not know who runs it.',
    permissions: 'Permissions',
    scopes: {
      'gyms:read': {
        title: 'Read',
        detail: 'View sessions, projects, parts, generations and members.',
      },
      'gyms:write': {
        title: 'Write',
        detail:
          'Create and edit data, register for sessions and upload images.',
      },
      'gyms:admin': {
        title: 'Admin',
        detail: 'Delete data, approve members and change roles.',
      },
    },
    adminOff: 'Admin is off by default. Tick it only if this app needs it.',
    unavailable: 'Not available for your role:',
    roleLimit:
      'Everything the app does is limited to what your role can do on the admin page.',
    allow: 'Allow',
    deny: 'Deny',
    requestFailed: 'The authorization request failed.',
    errorTitle: 'Cannot connect',
    invalidRequest: 'This authorization request is invalid.',
    notApproved:
      'Only members with admin page access can connect MCP clients. Ask an organizer to approve your account first.',
  },
  ko: {
    title: '앱을 GYMS에 연결',
    intro:
      '앱이 MCP로 회원님을 대신해 GYMS를 사용하려고 합니다. 직접 시작한 연결일 때만 허용하세요.',
    declaredName: '앱이 밝힌 이름',
    declaredNameNote:
      'GYMS가 확인한 이름이 아닙니다. 어떤 앱이든 원하는 이름을 쓸 수 있습니다.',
    noName: '이름 없음',
    destination: '허용하면 이동하는 곳',
    destinationDevice: (address: string) => `이 기기의 앱 (${address})`,
    destinationDeviceNote:
      '이 기기에서 실행 중인 프로그램이면 무엇이든 이 연결을 받을 수 있습니다.',
    destinationApp: (scheme: string) => `이 기기에서 ${scheme} 링크를 여는 앱`,
    destinationAppNote:
      '웹사이트가 아닙니다. 이 링크를 처리하는 앱이 연결을 받습니다.',
    metadataHost: '앱 정보를 가져온 곳',
    registered:
      '로그인 없이 스스로 등록한 앱입니다. GYMS는 누가 운영하는지 알지 못합니다.',
    permissions: '권한',
    scopes: {
      'gyms:read': {
        title: '읽기',
        detail: '세션, 프로젝트, 파트, 기수, 멤버를 조회합니다.',
      },
      'gyms:write': {
        title: '쓰기',
        detail: '데이터 생성과 수정, 세션 신청, 이미지 업로드를 합니다.',
      },
      'gyms:admin': {
        title: '관리',
        detail: '데이터 삭제, 멤버 승인, 역할 변경을 합니다.',
      },
    },
    adminOff: '관리 권한은 기본으로 꺼져 있습니다. 이 앱에 필요할 때만 켜세요.',
    unavailable: '현재 역할로는 줄 수 없는 권한:',
    roleLimit:
      '앱이 하는 모든 일은 회원님의 역할이 관리자 페이지에서 할 수 있는 범위로 제한됩니다.',
    allow: '허용',
    deny: '거부',
    requestFailed: '인가 요청에 실패했습니다.',
    errorTitle: '연결할 수 없습니다',
    invalidRequest: '올바르지 않은 인가 요청입니다.',
    notApproved:
      '관리자 페이지에 접근할 수 있는 멤버만 MCP 클라이언트를 연결할 수 있습니다. 먼저 운영진에게 계정 승인을 요청하세요.',
  },
} satisfies Record<Locale, unknown>

export type ConsentMessages = (typeof CONSENT_MESSAGES)[Locale]
