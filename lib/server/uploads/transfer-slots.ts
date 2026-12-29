// 서버가 이미지 바이트를 직접 옮기는 작업(URL 가져오기, 직접 업로드 완료)의 동시 실행 수를 제한한다.
// 전송 하나가 멀티파트 버퍼와 그 복사본(workerd에서 재면 약 20MB)을 메모리에 쥐므로, 한 사용자가 한 요청에 수십 개를 담아
// 한꺼번에 시작해도 메모리를 채우지 못하게 한다. 지키려는 것이 isolate의 메모리(128MB)라 isolate마다 센다.
import 'server-only'

import { createLeases } from '@/lib/server/leases'

/** 한 사용자가 동시에 실행할 수 있는 전송 수. */
export const MAX_TRANSFERS_PER_USER = 2
/** isolate 하나에서 동시에 실행할 수 있는 전송 수. */
export const MAX_TRANSFERS = 2

/** 전송 하나는 10분에서 끊긴다(remote-fetch.ts). 반납되지 않은 자리는 그 뒤에 비운다. */
const MAX_HOLD_MS = 15 * 60 * 1000

const running = createLeases()

/** 자리가 있으면 반납 함수를, 없으면 null을 돌려준다. 기다리지 않는다. 반납은 한 번만 적용된다. */
export function acquireTransferSlot(userId: string): (() => void) | null {
  if (
    running.count(userId) >= MAX_TRANSFERS_PER_USER ||
    running.count() >= MAX_TRANSFERS
  ) {
    return null
  }
  return running.hold(MAX_HOLD_MS, userId)
}

export const TRANSFERS_BUSY =
  'Too many image transfers are running. Wait for one to finish and try again.'
