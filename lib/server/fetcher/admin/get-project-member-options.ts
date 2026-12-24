// 권한·기수별 조회는 공유 캐시하지 않는다. 호출부가 권한을 먼저 확인해야 한다.
import 'server-only'

import { dedupeById } from '@/lib/admin/member-options'
import { getMembers } from '@/lib/server/fetcher/admin/get-members'

// 프로젝트 참여자 선택기용. 참여자는 기수와 무관하게 고르므로 전체 기수의 승인된 멤버를 읽는다.
// 선택기는 클라이언트 컴포넌트라 넘긴 필드가 모두 브라우저로 간다. 표시에 쓰는 필드만 골라 보내고
// 역할·이미지·기수는 넣지 않는다. 멤버가 여러 기수에 속해도 한 번만 나온다.
export async function getProjectMemberOptions() {
  const members = await getMembers({ kind: 'all' })

  return dedupeById(members).map(
    ({
      id,
      name,
      firstName,
      firstNameKo,
      lastName,
      lastNameKo,
      isForeigner,
      part,
    }) => ({
      id,
      name,
      firstName,
      firstNameKo,
      lastName,
      lastNameKo,
      isForeigner,
      part,
    })
  )
}
