// 권한·기수별 조회는 공유 캐시하지 않는다. 호출부가 권한을 먼저 확인해야 한다.
import 'server-only'

import type { SessionMemberOption } from '@/app/components/admin/session-part-participants-input'
import { groupMemberships } from '@/lib/admin/member-options'
import { getMembers } from '@/lib/server/fetcher/admin/get-members'

// 세션 참가자 선택기용. 참가자는 기수와 무관하게 고르므로 전체 기수의 승인된 멤버를 읽는다.
// 선택기는 클라이언트 컴포넌트라 넘긴 필드가 모두 브라우저로 간다. 이름 표시와 기수·파트 필터에
// 쓰는 필드만 골라 보내고 역할·이미지는 넣지 않는다. 멤버마다 소속 기수·파트를 한 항목에 모은다.
export async function getSessionMemberOptions(): Promise<
  SessionMemberOption[]
> {
  const members = await getMembers({ kind: 'all' })

  return groupMemberships(
    members.map(
      ({
        id,
        name,
        firstName,
        firstNameKo,
        lastName,
        lastNameKo,
        isForeigner,
        part,
        generationId,
        generation,
      }) => ({
        id,
        name,
        firstName,
        firstNameKo,
        lastName,
        lastNameKo,
        isForeigner,
        part,
        generationId,
        generation,
      })
    )
  )
}
