import { Metadata } from 'next'
import { redirect } from 'next/navigation'
import GDGoCYonseiLogo from '@/app/components/svg/gdgoc-yonsei-logo'
import ConfirmForm from '@/app/(admin)/auth/email-change/confirm-form'
import { getAuthSession } from '@/auth'
import { getAdminLocale, localizeAdminHref } from '@/lib/admin-i18n/server'
import {
  emailChangeSignInPath,
  isRecentSignIn,
} from '@/lib/server/services/admin/email-change'
import { requireSecondFactor } from '@/lib/server/second-factor/web-session'
import { signInAgainAction } from '@/app/(admin)/auth/email-change/actions'
import { EMAIL_CHANGE_MESSAGES } from '@/app/(admin)/auth/email-change/messages'

export const metadata: Metadata = {
  title: 'Confirm email change',
}

/**
 * 확인 메일의 링크가 여는 화면. 메일 보안 장비가 링크를 미리 열 수 있으므로 여기서는 토큰을 확인하지도,
 * 아무것도 바꾸지도 않는다. 로그인한 본인이 버튼을 눌러야 서버 액션이 변경을 적용한다.
 */
export default async function EmailChangePage({
  searchParams,
}: PageProps<'/auth/email-change'>) {
  const { token } = await searchParams

  const session = await getAuthSession()
  if (!session?.user?.id) {
    // 로그인한 뒤 이 화면으로 돌아온다.
    return redirect(emailChangeSignInPath(token))
  }

  const tokenText = typeof token === 'string' ? token : ''
  await requireSecondFactor(
    `/auth/email-change?${new URLSearchParams({ token: tokenText })}`
  )

  const locale = await getAdminLocale()
  const t = EMAIL_CHANGE_MESSAGES[locale]

  return (
    <div
      className={
        'bg-canvas flex min-h-dvh w-full items-center justify-center p-4'
      }
    >
      <div
        className={
          'border-hairline bg-surface shadow-soft flex w-full max-w-xl flex-col gap-6 rounded-xl border p-6 sm:p-8'
        }
      >
        <GDGoCYonseiLogo className={'h-8 w-auto self-start'} />
        {isRecentSignIn(session.session.createdAt) ? (
          <ConfirmForm
            locale={locale}
            token={tokenText}
            profileHref={localizeAdminHref('/admin/profile', locale)}
          />
        ) : (
          <form
            action={signInAgainAction.bind(null, tokenText)}
            className={'flex flex-col gap-6'}
            lang={locale}
          >
            <div className={'flex flex-col gap-1'}>
              <h1 className={'type-heading-2 text-ink'}>{t.title}</h1>
              <p className={'type-body-sm text-ink-muted'}>
                {t.signInAgainIntro}
              </p>
            </div>
            <button type={'submit'} className={'admin-btn-primary self-start'}>
              {t.signInAgain}
            </button>
          </form>
        )}
      </div>
    </div>
  )
}
