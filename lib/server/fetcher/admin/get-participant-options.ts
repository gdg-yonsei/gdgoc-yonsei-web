// 권한·기수별 조회는 공유 캐시하지 않는다. 호출부가 권한을 먼저 확인해야 한다.
import 'server-only'

import {
  groupMemberships,
  type ParticipantOption,
} from '@/lib/admin/member-options'
import { getAllMemberships } from '@/lib/server/fetcher/admin/get-members'

// 세션·프로젝트 참여자 선택기용. 참여자는 기수와 무관하게 고르므로 전체 기수의 승인된 멤버를 읽는다.
// 선택기는 클라이언트 컴포넌트라 넘긴 필드가 모두 브라우저로 간다. 이름 표시와 기수·파트 필터에
// 쓰는 필드만 골라 보내고 역할·이미지는 넣지 않는다. 겸임 파트로도 찾도록 멤버마다 모든 소속을 모은다.
export async function getParticipantOptions(): Promise<ParticipantOption[]> {
  const memberships = await getAllMemberships()

  return groupMemberships(
    memberships.map(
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
