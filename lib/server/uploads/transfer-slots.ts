// 서버가 이미지 바이트를 직접 옮기는 작업(URL 가져오기, 직접 업로드 완료)의 동시 실행 수를 제한한다.
// 전송 하나가 멀티파트 버퍼(약 20MB)를 메모리에 쥐므로, 한 사용자가 한 요청에 수십 개를 담아
// 한꺼번에 시작해도 서버 메모리를 채우지 못하게 한다. 운영이 단일 인스턴스라 메모리로 충분하다.
import 'server-only'

/** 한 사용자가 동시에 실행할 수 있는 전송 수. */
export const MAX_TRANSFERS_PER_USER = 2
/** 서버 전체에서 동시에 실행할 수 있는 전송 수. */
export const MAX_TRANSFERS = 4

const runningByUser = new Map<string, number>()
let running = 0

/** 자리가 있으면 반납 함수를, 없으면 null을 돌려준다. 기다리지 않는다. 반납은 한 번만 적용된다. */
export function acquireTransferSlot(userId: string): (() => void) | null {
  const mine = runningByUser.get(userId) ?? 0
  if (mine >= MAX_TRANSFERS_PER_USER || running >= MAX_TRANSFERS) return null

  runningByUser.set(userId, mine + 1)
  running += 1

  let released = false
  return () => {
    if (released) return
    released = true
    running -= 1
    const left = (runningByUser.get(userId) ?? 1) - 1
    if (left > 0) runningByUser.set(userId, left)
    else runningByUser.delete(userId)
  }
}

export const TRANSFERS_BUSY =
  'Too many image transfers are running. Wait for one to finish and try again.'
