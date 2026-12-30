'use server'

import {
  runAdminFormAction,
  type AdminFormState,
} from '@/lib/server/actions/admin-form-action'
import { deleteMember } from '@/lib/server/services/admin/members'

/** 권한과 2차 인증은 삭제 서비스가 확인한다. */
export async function deleteMemberAccountAction(
  memberId: string,
  _prev: AdminFormState
): Promise<AdminFormState> {
  void _prev
  return runAdminFormAction({
    run: (actor) => deleteMember(actor, memberId),
    redirectTo: '/admin/members',
  })
}
