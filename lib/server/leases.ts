/**
 * 이 isolate에서 지금 쓰고 있는 자리. 방문자가 연결을 끊으면 Workers는 요청을 취소하고, 그러면 `finally`의 반납이
 * 실행되지 않을 수 있다. 그래서 자리마다 기한을 두고, 기한이 지나면 반납된 것으로 본다.
 */
import 'server-only'

export type Lease = { owner: string; until: number }

export function createLeases() {
  const held = new Set<Lease>()

  return {
    /** 쓰고 있는 자리 수. `owner`를 주면 그 주인의 것만 센다. */
    count(owner?: string): number {
      const now = Date.now()
      let count = 0
      for (const lease of held) {
        if (lease.until <= now) held.delete(lease)
        else if (owner === undefined || lease.owner === owner) count += 1
      }
      return count
    },
    /** 자리를 하나 쓴다. 돌려준 함수로 반납한다. 여러 번 불러도 한 번만 반납된다. */
    hold(ms: number, owner = ''): () => void {
      const lease = { owner, until: Date.now() + ms }
      held.add(lease)
      return () => {
        held.delete(lease)
      }
    },
  }
}
