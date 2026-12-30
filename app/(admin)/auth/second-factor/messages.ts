import type { Locale } from '@/lib/i18n'

/** 2차 인증 문구. 관리자 사전(Provider) 밖의 로그인 확인 화면에서도 쓰므로 따로 둔다. */
export const SECOND_FACTOR_MESSAGES = {
  en: {
    signInTitle: 'Verify it is you',
    signInIntro:
      'Super admins must pass a second check every time they sign in. Use a passkey or an authenticator app.',
    noMethod:
      'This account has no passkey or authenticator app, so it cannot be verified. Ask another super admin or the site operator to reset your access.',
    signOut: 'Sign in with another account',
    stepUpTitle: 'Confirm this action',
    stepUpIntro:
      'This action is hard to undo. Verify it is you once more to continue.',
    usePasskey: 'Use a passkey',
    codeLabel: 'Authenticator code or recovery code',
    submitCode: 'Verify code',
    cancel: 'Cancel',
    wrong: 'The code is not correct. Check it and try again.',
    used: 'That code was already used. Wait for the next code and enter it.',
    locked:
      'Too many wrong codes, so authenticator codes are blocked for a while. Use a passkey or a recovery code.',
    noPasskey: 'This account has no passkey. Use a code instead.',
    failed: 'Verification failed. Try again.',
  },
  ko: {
    signInTitle: '본인 확인',
    signInIntro:
      '최고관리자는 로그인할 때마다 한 번 더 확인합니다. 패스키나 인증 앱을 사용해 주세요.',
    noMethod:
      '이 계정에는 등록된 패스키나 인증 앱이 없어 확인할 수 없습니다. 다른 최고관리자나 사이트 운영자에게 권한 복구를 요청해 주세요.',
    signOut: '다른 계정으로 로그인',
    stepUpTitle: '한 번 더 확인해 주세요',
    stepUpIntro: '되돌리기 어려운 작업입니다. 계속하려면 본인인지 확인합니다.',
    usePasskey: '패스키로 확인',
    codeLabel: '인증 앱 코드 또는 복구 코드',
    submitCode: '코드 확인',
    cancel: '취소',
    wrong: '코드가 맞지 않습니다. 확인하고 다시 입력해 주세요.',
    used: '이미 사용한 코드입니다. 다음 코드가 나오면 입력해 주세요.',
    locked:
      '코드를 여러 번 틀려 인증 앱 코드를 잠시 받지 않습니다. 패스키나 복구 코드를 사용해 주세요.',
    noPasskey: '등록된 패스키가 없습니다. 코드로 확인해 주세요.',
    failed: '확인하지 못했습니다. 다시 시도해 주세요.',
  },
} satisfies Record<Locale, unknown>
