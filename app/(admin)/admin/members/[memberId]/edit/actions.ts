'use server'

import {
  runAdminFormAction,
  type AdminFormState,
} from '@/lib/server/actions/admin-form-action'
import { parseMemberForm } from '@/lib/server/form-data/admin-forms'
import { readString } from '@/lib/server/form-data/fields'
import { updateMember } from '@/lib/server/services/admin/members'

export async function updateMemberAction(
  memberId: string,
  _prev: AdminFormState,
  formData: FormData
) {
  return runAdminFormAction({
    run: (actor) =>
      updateMember(actor, memberId, parseMemberForm(formData), {
        renderedEmail: readString(formData, 'renderedEmail'),
      }),
    // 자기 이메일을 바꾸려 했다면 확인 메일 안내가 있는 프로필로 보낸다.
    redirectTo: (data) =>
      data.emailChangePending ? '/admin/profile' : `/admin/members/${memberId}`,
  })
}
