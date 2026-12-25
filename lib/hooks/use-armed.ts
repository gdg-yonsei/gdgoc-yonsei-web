'use client'

import { useEffect, useState } from 'react'

// 다른 창이 닫히며 떨어지는 두 번째 클릭(더블클릭재킹)이 허용·확정 버튼에 닿지 않게, 화면이 보이고
// 이만큼 지나야 버튼이 동작한다. 포커스가 바뀌거나 가려지면 처음부터 다시 센다. 덮고 있던 창이 닫히면
// 클릭보다 먼저 포커스가 옮겨 오므로 `document.hasFocus()`는 보지 않는다(앱 안 브라우저는 늘 false일 수 있다).
const ARM_DELAY_MS = 1000

export function useArmed(): boolean {
  const [armed, setArmed] = useState(false)

  useEffect(() => {
    let timer: number | undefined
    const arm = () => {
      window.clearTimeout(timer)
      if (document.visibilityState === 'visible') {
        timer = window.setTimeout(() => setArmed(true), ARM_DELAY_MS)
      }
    }
    const restart = () => {
      setArmed(false)
      arm()
    }

    arm()
    window.addEventListener('focus', restart)
    window.addEventListener('blur', restart)
    document.addEventListener('visibilitychange', restart)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('focus', restart)
      window.removeEventListener('blur', restart)
      document.removeEventListener('visibilitychange', restart)
    }
  }, [])

  return armed
}
