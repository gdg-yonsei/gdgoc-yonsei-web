import type { Locale } from '@/lib/i18n'

/** 이메일 변경 확인 화면 문구. 이 화면에서만 쓰므로 관리자 공용 사전과 따로 둔다. */
export const EMAIL_CHANGE_MESSAGES = {
  en: {
    title: 'Confirm your new email',
    intro:
      'You asked to change the sign-in email of your GYMS account. Press the button to start using the new address.',
    confirm: 'Confirm the change',
    done: 'Your sign-in email has been changed.',
    failed:
      'The email could not be changed. The link may be wrong or expired, it may belong to a different account than the one signed in, or the address may already be in use. Request the change again from your profile.',
    toProfile: 'Go to profile',
    signInAgainIntro:
      'You asked to change the sign-in email of your GYMS account. To protect the account, sign in again first. You will come back to this page.',
    signInAgain: 'Sign in again',
  },
  ko: {
    title: '새 이메일 확인',
    intro:
      'GYMS 계정의 로그인 이메일을 바꾸도록 요청하셨습니다. 버튼을 누르면 새 주소를 쓰기 시작합니다.',
    confirm: '변경 확인',
    done: '로그인 이메일을 바꿨습니다.',
    failed:
      '이메일을 바꾸지 못했습니다. 링크가 잘못됐거나 만료됐을 수 있고, 지금 로그인한 계정이 요청한 계정과 다르거나, 이미 쓰이는 주소일 수 있습니다. 프로필에서 다시 요청해 주세요.',
    toProfile: '프로필로 이동',
    signInAgainIntro:
      'GYMS 계정의 로그인 이메일을 바꾸도록 요청하셨습니다. 계정을 보호하기 위해 먼저 다시 로그인해 주세요. 로그인하면 이 화면으로 돌아옵니다.',
    signInAgain: '다시 로그인',
  },
} satisfies Record<Locale, unknown>
