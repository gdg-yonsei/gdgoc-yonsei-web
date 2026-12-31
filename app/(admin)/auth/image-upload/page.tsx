import { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { ReactNode } from 'react'
import GDGoCYonseiLogo from '@/app/components/svg/gdgoc-yonsei-logo'
import { IMAGE_UPLOAD_MESSAGES } from '@/app/(admin)/auth/image-upload/messages'
import UploadForm from '@/app/(admin)/auth/image-upload/upload-form'
import { getAuthSession } from '@/auth'
import { getAdminLocale } from '@/lib/admin-i18n/server'
import { requireSecondFactor } from '@/lib/server/second-factor/web-session'
import { authorizeTarget } from '@/lib/server/services/admin/images/shared'
import {
  imageUploadPath,
  imageUploadSignInPath,
  parseImageTarget,
} from '@/lib/server/services/admin/images/upload-link'
import { getWebActor } from '@/lib/server/services/admin/web-actor'

export const metadata: Metadata = {
  title: 'Upload images',
}

/**
 * MCP 도구 `get_image_upload_link`가 주는 링크. 관리자 레이아웃 밖이라 로그인, 2차 인증, 권한을 여기서 확인한다.
 * 업로드는 관리자 폼과 같은 API를 쓴다.
 */
export default async function ImageUploadPage({
  searchParams,
}: PageProps<'/auth/image-upload'>) {
  const target = parseImageTarget((await searchParams).target)
  const locale = await getAdminLocale()
  const t = IMAGE_UPLOAD_MESSAGES[locale]

  const card = (title: string, children: ReactNode) => (
    <div
      className={
        'bg-canvas flex min-h-dvh w-full items-center justify-center p-4'
      }
    >
      <div
        className={
          'border-hairline bg-surface shadow-soft flex w-full max-w-xl flex-col gap-6 rounded-xl border p-6 sm:p-8'
        }
        lang={locale}
      >
        <GDGoCYonseiLogo className={'h-8 w-auto self-start'} />
        <div className={'flex flex-col gap-2'}>
          <h1 className={'type-heading-2 text-ink'}>{title}</h1>
          {children}
        </div>
      </div>
    </div>
  )
  const problem = (message: string) =>
    card(
      t.errorTitle,
      <p role={'alert'} className={'type-body-sm text-danger'}>
        {message}
      </p>
    )

  if (!target) return problem(t.invalidLink)

  const session = await getAuthSession()
  if (!session?.user?.id) return redirect(imageUploadSignInPath(target))
  await requireSecondFactor(imageUploadPath(target))

  const actor = await getWebActor()
  if (!actor || !authorizeTarget(actor, target).ok) return problem(t.notAllowed)

  return card(
    t.title[target],
    <>
      <p className={'type-body-sm text-ink-muted'}>{t.intro}</p>
      <p className={'type-body-sm text-ink-muted'}>
        {t.account(session.user.name || session.user.email)}
      </p>
      <p className={'type-caption text-ink-muted pb-4'}>{t.notice}</p>
      <UploadForm locale={locale} target={target} userId={actor.userId} />
    </>
  )
}
