import AdminDefaultLayout from '@/app/components/admin/admin-default-layout'
import Image from 'next/image'
import Link from 'next/link'
import { getAuthSession } from '@/auth'
import { redirect } from 'next/navigation'
import {
  loadViewableSession,
  requireViewableSession,
} from '@/app/(admin)/admin/sessions/_lib/viewable-session'
import AdminNavigationButton from '@/app/components/admin/admin-navigation-button'
import DataEditLink from '@/app/components/admin/data-edit-link'
import { ChevronLeftIcon } from '@heroicons/react/24/outline'
import { formatUserName } from '@/lib/format/user-name'
import DataDeleteButton from '@/app/components/admin/data-delete-button'
import { Metadata } from 'next'
import SafeMDX from '@/app/components/safe-mdx'
import {
  formatAdminDate,
  getAdminLocale,
  getAdminMessages,
  localizeAdminHref,
} from '@/lib/admin-i18n/server'
import BilingualPanel from '@/app/components/admin/bilingual-panel'
import { hasPermission } from '@/lib/server/permission/has-permission'
import {
  RemoveParticipantButton,
  UnregisterButton,
} from '@/app/(admin)/admin/sessions/[sessionId]/participant-actions'
import { sessionWallClockNow } from '@/lib/format/datetime'
import { requirePermission } from '@/lib/server/permission/require-permission'

export async function generateMetadata({
  params,
}: PageProps<'/admin/sessions/[sessionId]'>): Promise<Metadata> {
  await requirePermission('get', 'sessionsPage')
  const { sessionId } = await params
  // 볼 수 없는 세션의 이름이 제목으로 새지 않게 본문과 같은 판정을 쓴다.
  const viewable = await loadViewableSession(sessionId)

  return {
    title: viewable?.ok ? `Session: ${viewable.data.session.name}` : 'Session',
  }
}

export default async function SessionPage({
  params,
}: PageProps<'/admin/sessions/[sessionId]'>) {
  await requirePermission('get', 'sessionsPage')
  const locale = await getAdminLocale()
  const t = getAdminMessages(locale)
  const { sessionId } = await params
  // 작성자, 참가자, 그 기수에 접근할 수 있는 사람만 상세(명단 포함)를 본다.
  // 다른 기수의 열린 세션은 신청 화면에서 신청에 필요한 정보만 보여 준다.
  const viewable = await requireViewableSession(sessionId)
  if (viewable.access !== 'full') {
    redirect(localizeAdminHref(`/admin/sessions/${sessionId}/register`, locale))
  }
  const sessionData = viewable.session

  const session = await getAuthSession()

  // 작성자·코어 이상만 참가자 명단을 직접 관리할 수 있다.
  const canManageParticipants = await hasPermission(
    session?.user?.id,
    'put',
    'sessions',
    sessionData.authorId
  )
  const isRegistered = sessionData.userToSession.some(
    (participant) => participant.userId === session?.user?.id
  )
  // 세션 시간은 Seoul 벽시계를 UTC 라벨로 저장한 값이다. 종료 시각이 없는
  // 세션은 등록·취소 액션과 같이 열린 것으로 본다.
  const registrationOpen =
    sessionData.endAt === null || sessionData.endAt > sessionWallClockNow()

  return (
    <AdminDefaultLayout>
      <AdminNavigationButton href={'/admin/sessions'}>
        <ChevronLeftIcon className={'size-8'} />
        <p className={'text-lg'}>{t.sessions}</p>
      </AdminNavigationButton>
      <div className={'flex items-center gap-2'}>
        <div className={'admin-title'}>{sessionData.name}</div>
        <DataEditLink
          session={session}
          dataOwnerId={sessionData.authorId}
          dataType={'sessions'}
          href={localizeAdminHref(`/admin/sessions/${sessionId}/edit`, locale)}
        />
        <DataDeleteButton
          session={session}
          dataType={'sessions'}
          dataId={sessionId}
        />
      </div>
      {sessionData.displayOnWebsite &&
        sessionData.endAt !== null &&
        sessionData.endAt <= sessionWallClockNow() &&
        sessionData.part?.generation?.name && (
          <div className={'flex items-center justify-start gap-2'}>
            <Link
              href={`/ko/session/${sessionData.part.generation.name}/${sessionId}`}
              target={'_blank'}
              rel={'noreferrer noopener'}
              className={'bg-primary rounded-lg p-1 px-3 text-sm text-white'}
            >
              {t.viewPublishedKo}
            </Link>
            <Link
              href={`/en/session/${sessionData.part.generation.name}/${sessionId}`}
              target={'_blank'}
              rel={'noreferrer noopener'}
              className={'bg-primary rounded-lg p-1 px-3 text-sm text-white'}
            >
              {t.viewPublishedEn}
            </Link>
          </div>
        )}
      <div className={'admin-form-grid gap-2'}>
        <div className={'admin-form-grid-full'}>
          <BilingualPanel
            enTitle={t.english}
            koTitle={t.korean}
            enContent={
              <div className={'admin-card'}>
                <div className={'admin-field-label'}>{t.nameEn}</div>
                <div className={'admin-field-value'}>{sessionData.name}</div>
              </div>
            }
            koContent={
              <div className={'admin-card'}>
                <div className={'admin-field-label'}>{t.nameKo}</div>
                <div className={'admin-field-value'}>{sessionData.nameKo}</div>
              </div>
            }
          />
        </div>
        <div className={'admin-card'}>
          <div className={'admin-field-label'}>{t.part}</div>
          <div className={'admin-field-value'}>{sessionData?.part?.name}</div>
        </div>
        <div className={'admin-card'}>
          <div className={'admin-field-label'}>{t.generation}</div>
          <div className={'admin-field-value'}>
            {sessionData?.part?.generation?.name}
          </div>
        </div>
        <div className={'admin-card'}>
          <div className={'admin-field-label'}>{t.maxCapacity}</div>
          <div className={'admin-field-value'}>{sessionData.maxCapacity}</div>
        </div>
        <div className={'admin-card'}>
          <div className={'admin-field-label'}>{t.author}</div>
          <div className={'admin-field-value'}>
            {formatUserName(
              sessionData.author?.name,
              sessionData.author?.firstName,
              sessionData.author?.lastName,
              sessionData.author?.isForeigner
            )}
          </div>
        </div>
        <div className={'admin-card'}>
          <div className={'admin-field-label'}>
            {t.participants} {sessionData.userToSession.length}/
            {sessionData.maxCapacity}
          </div>
          <div className={'admin-field-value max-h-48 overflow-y-auto'}>
            {sessionData.userToSession.map((user) => (
              <div
                key={user.userId}
                className={'flex items-center justify-between gap-2'}
              >
                <span>
                  {user.user.firstNameKo
                    ? formatUserName(
                        user.user.name,
                        user.user.firstNameKo,
                        user.user.lastNameKo,
                        user.user.isForeigner,
                        true
                      )
                    : formatUserName(
                        user.user.name,
                        user.user.firstName,
                        user.user.lastName,
                        user.user.isForeigner
                      )}
                </span>
                {canManageParticipants && (
                  <RemoveParticipantButton
                    sessionId={sessionId}
                    userId={user.userId}
                  />
                )}
              </div>
            ))}
          </div>
          {isRegistered && registrationOpen && (
            <div className={'pt-2'}>
              <UnregisterButton sessionId={sessionId} />
            </div>
          )}
        </div>
        <div className={'admin-card'}>
          <div className={'admin-field-label'}>{t.internalOpen}</div>
          <div className={'admin-field-value'}>
            {sessionData.internalOpen ? t.trueValue : t.falseValue}
          </div>
        </div>
        <div className={'admin-card'}>
          <div className={'admin-field-label'}>{t.publicOpen}</div>
          <div className={'admin-field-value'}>
            {sessionData.publicOpen ? t.trueValue : t.falseValue}
          </div>
        </div>
        <div className={'admin-card'}>
          <div className={'admin-field-label'}>{t.sessionType}</div>
          <div className={'admin-field-value'}>
            {sessionData.type === 'General Session'
              ? t.generalSession
              : sessionData.type === 'Part Session'
                ? t.partSession
                : sessionData.type}
          </div>
        </div>
        <div className={'admin-card'}>
          <div className={'admin-field-label'}>{t.displayOnWebsite}</div>
          <div className={'admin-field-value'}>
            {sessionData.displayOnWebsite ? t.trueValue : t.falseValue}
          </div>
        </div>
        <div className={'admin-form-grid-full'}>
          <BilingualPanel
            enTitle={t.english}
            koTitle={t.korean}
            enContent={
              <div className={'admin-card'}>
                <div className={'admin-field-label'}>{t.locationEn}</div>
                <div className={'admin-field-value'}>
                  {sessionData.location}
                </div>
              </div>
            }
            koContent={
              <div className={'admin-card'}>
                <div className={'admin-field-label'}>{t.locationKo}</div>
                <div className={'admin-field-value'}>
                  {sessionData.locationKo}
                </div>
              </div>
            }
          />
        </div>
        <div className={'admin-card'}>
          <div className={'admin-field-label'}>{t.startTime}</div>
          <div className={'admin-field-value'}>
            {sessionData?.startAt
              ? formatAdminDate(sessionData.startAt, locale, {
                  year: 'numeric',
                  month: 'long',
                  hour: 'numeric',
                  minute: 'numeric',
                  day: 'numeric',
                  // 세션 시간은 Seoul 벽시계를 UTC 라벨로 저장한 값이다.
                  timeZone: 'UTC',
                })
              : t.tbd}
          </div>
        </div>
        <div className={'admin-card'}>
          <div className={'admin-field-label'}>{t.endTime}</div>
          <div className={'admin-field-value'}>
            {sessionData?.endAt
              ? formatAdminDate(sessionData.endAt, locale, {
                  year: 'numeric',
                  month: 'long',
                  hour: 'numeric',
                  minute: 'numeric',
                  day: 'numeric',
                  timeZone: 'UTC',
                })
              : t.tbd}
          </div>
        </div>
        <div className={'admin-card'}>
          <div className={'admin-field-label'}>{t.createdAt}</div>
          <div className={'admin-field-value'}>
            {formatAdminDate(sessionData.createdAt, locale, {
              year: 'numeric',
              month: 'long',
              hour: 'numeric',
              minute: 'numeric',
              day: 'numeric',
              // createdAt/updatedAt 은 실제 시각이므로 Seoul 시간대로 표시한다.
              timeZone: 'Asia/Seoul',
            })}
          </div>
        </div>
        <div className={'admin-card'}>
          <div className={'admin-field-label'}>{t.updatedAt}</div>
          <div className={'admin-field-value'}>
            {formatAdminDate(sessionData.updatedAt, locale, {
              year: 'numeric',
              month: 'long',
              hour: 'numeric',
              minute: 'numeric',
              day: 'numeric',
              timeZone: 'Asia/Seoul',
            })}
          </div>
        </div>
        <div className={'admin-form-grid-full'}>
          <BilingualPanel
            enTitle={t.english}
            koTitle={t.korean}
            enContent={
              <div className={'admin-card prose max-w-none'}>
                <div className={'admin-field-label'}>{t.descriptionEn}</div>
                <SafeMDX source={sessionData.description} />
              </div>
            }
            koContent={
              <div className={'admin-card prose max-w-none'}>
                <div className={'admin-field-label'}>{t.descriptionKo}</div>
                <SafeMDX source={sessionData.descriptionKo} />
              </div>
            }
          />
        </div>
      </div>

      <div
        className={'admin-form-grid-full grid grid-cols-1 gap-2 sm:grid-cols-2'}
      >
        <div className={'mx-auto flex w-full max-w-lg flex-col py-2'}>
          <div className={'admin-field-label'}>{t.mainImage}</div>
          <Image
            src={sessionData.mainImage}
            alt={sessionData.mainImage}
            width={600}
            height={400}
            className={'w-full'}
            placeholder={'blur'}
            blurDataURL={'/default-image.png'}
          />
        </div>
        <div className={'mx-auto flex w-full max-w-lg flex-col py-2'}>
          <div className={'admin-field-label'}>{t.contentImages}</div>
          {sessionData.images.map((image, index) => (
            <Image
              key={index}
              src={image}
              alt={image}
              width={600}
              height={400}
              className={'w-full'}
              placeholder={'blur'}
              blurDataURL={'/default-image.png'}
            />
          ))}
        </div>
      </div>
    </AdminDefaultLayout>
  )
}
