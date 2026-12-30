import { count, eq } from 'drizzle-orm'
import { deleteMemberAccountAction } from '@/app/(admin)/admin/members/[memberId]/actions'
import SubmitButton from '@/app/components/admin/data-delete-button/submit-button'
import DataForm from '@/app/components/admin/data-form'
import { db } from '@/db'
import { projects } from '@/db/schema/projects'
import { sessions } from '@/db/schema/sessions'
import { getAdminLocale, getAdminMessages } from '@/lib/admin-i18n/server'
import { fillTemplate } from '@/lib/format/text'

/** 멤버 계정 삭제. 남는 글이 몇 개인지 먼저 알린다. */
export default async function DeleteMember({
  memberId,
  name,
}: {
  memberId: string
  name: string
}) {
  const t = getAdminMessages(await getAdminLocale())
  const [[authoredSessions], [authoredProjects]] = await db.batch([
    db
      .select({ total: count() })
      .from(sessions)
      .where(eq(sessions.authorId, memberId)),
    db
      .select({ total: count() })
      .from(projects)
      .where(eq(projects.authorId, memberId)),
  ])

  return (
    <DataForm action={deleteMemberAccountAction.bind(null, memberId)}>
      <SubmitButton
        className={'admin-btn-danger min-h-9 px-3'}
        questionText={fillTemplate(t.deleteMemberConfirm, {
          name,
          sessions: authoredSessions!.total,
          projects: authoredProjects!.total,
        })}
      >
        {t.deleteMember}
      </SubmitButton>
    </DataForm>
  )
}
