import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { signInWithAnotherAccountAction } from '@/app/(admin)/auth/second-factor/actions'
import { SECOND_FACTOR_MESSAGES } from '@/app/(admin)/auth/second-factor/messages'
import SignInCheck from '@/app/(admin)/auth/second-factor/sign-in-check'
import GDGoCYonseiLogo from '@/app/components/svg/gdgoc-yonsei-logo'
import { getAuthSession } from '@/auth'
import { getAdminLocale } from '@/lib/admin-i18n/server'
import { secondFactorReturnPath } from '@/lib/server/second-factor/return-path'
import { isSecondFactorPending } from '@/lib/server/second-factor/web-session'
import { listSecondFactors } from '@/lib/server/services/admin/second-factor-settings'

export const metadata: Metadata = {
  title: 'Verify',
}

/** 최고관리자가 로그인한 뒤 한 번 더 확인하는 화면. 확인할 것이 없는 사람은 가려던 곳으로 보낸다. */
export default async function SecondFactorPage({
  searchParams,
}: PageProps<'/auth/second-factor'>) {
  const returnTo = secondFactorReturnPath((await searchParams).next)
  const session = await getAuthSession()
  if (!session) redirect('/auth/sign-in')
  if (!(await isSecondFactorPending())) redirect(returnTo)

  const locale = await getAdminLocale()
  const t = SECOND_FACTOR_MESSAGES[locale]
  const factors = await listSecondFactors(session.user.id)
  const registered = factors.passkeys.length > 0 || factors.totpSince !== null

  return (
    <div
      className={
        'bg-canvas flex min-h-dvh w-full items-center justify-center p-4'
      }
    >
      <main
        lang={locale}
        className={
          'border-hairline bg-surface shadow-soft flex w-full max-w-md flex-col gap-6 rounded-xl border p-6 sm:p-8'
        }
      >
        <GDGoCYonseiLogo className={'self-start'} />
        <div className={'flex flex-col gap-1'}>
          <h1 className={'type-heading-2 text-ink'}>{t.signInTitle}</h1>
          <p className={'type-body-sm text-ink-muted'}>
            {registered ? t.signInIntro : t.noMethod}
          </p>
          <p className={'type-caption text-ink-subtle break-all'}>
            {session.user.email}
          </p>
        </div>
        {registered && <SignInCheck locale={locale} returnTo={returnTo} />}
        <form action={signInWithAnotherAccountAction}>
          <button type={'submit'} className={'admin-btn-secondary w-full'}>
            {t.signOut}
          </button>
        </form>
      </main>
    </div>
  )
}
