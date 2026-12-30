/** 레이아웃 권한 외에 대상 역할·기수를 authorizeMemberEdit으로 확인한다. 다른 사람의 이메일은 LEAD만 고친다. */
import AdminDefaultLayout from '@/app/components/admin/admin-default-layout'
import AdminNavigationButton from '@/app/components/admin/admin-navigation-button'
import { ChevronLeftIcon } from '@heroicons/react/24/outline'
import { getMember } from '@/lib/server/fetcher/admin/get-member'
import { formatUserName } from '@/lib/format/user-name'
import { updateMemberAction } from '@/app/(admin)/admin/members/[memberId]/edit/actions'
import { requirePermission } from '@/lib/server/permission/require-permission'
import { forbidden, notFound } from 'next/navigation'
import { authorizeMemberEdit } from '@/lib/server/services/admin/members'
import { canChangeMemberEmail } from '@/lib/server/services/admin/authorize'
import { refuseRoleChange } from '@/lib/server/services/admin/member-rules'
import { getWebActor } from '@/lib/server/services/admin/web-actor'
import ImageUpload from '@/app/(admin)/admin/members/[memberId]/edit/image-upload'
import SubmitButton from '@/app/components/admin/submit-button'
import AppointmentCheck from '@/app/(admin)/admin/members/[memberId]/edit/appointment-check'
import MemberRoleManager from '@/app/(admin)/admin/members/[memberId]/edit/member-role-manager'
import DataInput from '@/app/components/admin/data-input'
import DataForm from '@/app/components/admin/data-form'
import { Metadata } from 'next'
import { savedVersionKey } from '@/lib/admin/form-version'
import { getAdminLocale, getAdminMessages } from '@/lib/admin-i18n/server'
import BilingualPanel from '@/app/components/admin/bilingual-panel'
import { connection } from 'next/server'
import type { Role } from '@/db/schema/users'

const ROLES: Role[] = [
  'UNVERIFIED',
  'MEMBER',
  'CORE',
  'LEAD',
  'ALUMNUS',
  'SUPER_ADMIN',
]

export const metadata: Metadata = {
  title: 'Edit Member',
}

export default async function EditMemberPage({
  params,
}: PageProps<'/admin/members/[memberId]/edit'>) {
  await connection()
  await requirePermission('get', 'membersPage')
  const locale = await getAdminLocale()
  const t = getAdminMessages(locale)
  const { memberId } = await params

  await requirePermission('put', 'members', memberId)

  const actor = await getWebActor()
  const editable = actor ? await authorizeMemberEdit(actor, memberId) : null
  if (!actor || !editable) forbidden()
  if (!editable.ok) {
    if (editable.code === 'NOT_FOUND') notFound()
    forbidden()
  }
  const emailReadOnly = !canChangeMemberEmail(actor, editable.data)
  const memberData = await getMember(memberId)
  if (!memberData) {
    notFound()
  }
  // 고를 수 있는 역할만 보인다. 바꿀 수 있는 역할이 없으면 역할 칸을 두지 않는다.
  const selectableRoles = ROLES.filter(
    (role) =>
      role === memberData.role || !refuseRoleChange(actor, editable.data, role)
  )
  const updateMemberActionWithMemberId = updateMemberAction.bind(null, memberId)

  return (
    <AdminDefaultLayout>
      <AdminNavigationButton href={`/admin/members/${memberId}`}>
        <ChevronLeftIcon className={'size-8'} />
        <p>{memberData.name}</p>
      </AdminNavigationButton>
      <div className={'admin-title py-4'}>
        {t.edit}{' '}
        {formatUserName(
          memberData.name,
          memberData.firstName,
          memberData.lastName,
          memberData.isForeigner
        )}
      </div>
      <div className={'flex flex-col gap-4'}>
        {/* 저장된 버전마다 key를 바꿔, 저장 후 돌아왔을 때 이전 편집 내용 대신 저장된 값을 보여 준다. */}
        <DataForm
          key={savedVersionKey(memberData.updatedAt)}
          action={updateMemberActionWithMemberId}
          className={'admin-form-grid w-full gap-4'}
        >
          <ImageUpload
            image={memberData.image}
            memberId={memberData.id}
            name={'profileImage'}
          />
          <DataInput
            title={`${t.githubName}*`}
            defaultValue={memberData.name}
            name={'name'}
            placeholder={t.githubName}
          />
          <div className={'admin-form-grid-full'}>
            <BilingualPanel
              enTitle={t.english}
              koTitle={t.korean}
              fieldLabel={t.name}
              requiredBoth={true}
              enFieldNames={['firstName', 'lastName']}
              koFieldNames={['firstNameKo', 'lastNameKo']}
              enContent={
                <div className={'grid grid-cols-1 gap-2 sm:grid-cols-2'}>
                  <DataInput
                    title={`${t.firstNameEn}*`}
                    defaultValue={memberData.firstName}
                    name={'firstName'}
                    placeholder={'Yonsei'}
                  />
                  <DataInput
                    title={`${t.lastNameEn}*`}
                    defaultValue={memberData.lastName}
                    name={'lastName'}
                    placeholder={'Kim'}
                  />
                </div>
              }
              koContent={
                <div className={'grid grid-cols-1 gap-2 sm:grid-cols-2'}>
                  <DataInput
                    title={`${t.firstNameKo}*`}
                    defaultValue={memberData.firstNameKo}
                    name={'firstNameKo'}
                    placeholder={'연세'}
                  />
                  <DataInput
                    title={`${t.lastNameKo}*`}
                    defaultValue={memberData.lastNameKo}
                    name={'lastNameKo'}
                    placeholder={'김'}
                  />
                </div>
              }
            />
          </div>
          {/* 폼이 그려질 때의 주소. 저장 시점의 주소와 다르면 서비스가 저장을 거부한다. */}
          <input
            type={'hidden'}
            name={'renderedEmail'}
            value={memberData.email}
          />
          <DataInput
            title={t.email}
            defaultValue={memberData.email}
            name={'email'}
            placeholder={t.email}
            readOnly={emailReadOnly}
          />
          <DataInput
            title={t.githubId}
            defaultValue={memberData.githubId}
            name={'githubId'}
            placeholder={t.githubId}
          />
          <DataInput
            title={t.instagramId}
            defaultValue={memberData.instagramId}
            name={'instagramId'}
            placeholder={t.instagramId}
          />
          <DataInput
            title={t.linkedInProfileUrl}
            defaultValue={memberData.linkedInId}
            name={'linkedInId'}
            placeholder={t.linkedInProfileUrl}
            type={'link'}
          />
          <DataInput
            title={t.major}
            defaultValue={memberData.major}
            name={'major'}
            placeholder={t.major}
          />
          <DataInput
            title={t.studentId}
            defaultValue={memberData.studentId}
            name={'studentId'}
            placeholder={t.studentId}
          />
          <DataInput
            title={t.telephone}
            defaultValue={memberData.telephone}
            name={'telephone'}
            placeholder={t.telephoneOnlyNumber}
          />
          <DataInput
            title={t.foreigner}
            defaultValue={'true'}
            name={'isForeigner'}
            placeholder={''}
            type={'checkbox'}
            isChecked={memberData.isForeigner}
          />

          {selectableRoles.length > 1 && (
            <MemberRoleManager
              userRole={memberData.role}
              roles={selectableRoles}
            />
          )}
          {memberData.role !== 'SUPER_ADMIN' &&
            selectableRoles.includes('SUPER_ADMIN') && (
              <AppointmentCheck memberId={memberId} />
            )}
          <SubmitButton />
        </DataForm>
      </div>
    </AdminDefaultLayout>
  )
}
