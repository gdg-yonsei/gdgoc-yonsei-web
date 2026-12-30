'use client'

import { useEffect } from 'react'
import { useSetAtom } from 'jotai'
import { hasUnsavedInputState } from '@/lib/admin/atoms'

/** 저장하지 않은 입력이 있을 때 링크 이동, 뒤로 가기, 새로고침·닫기 전에 확인한다.
 * App Router에는 이동을 막는 공용 훅이 없고 `onNavigate`는 링크마다 달아야 하므로 문서 단위로 듣는다. */
export function useLeaveGuard(active: boolean, message: string) {
  const setUnsaved = useSetAtom(hasUnsavedInputState)

  useEffect(() => {
    setUnsaved(active)
    return () => setUnsaved(false)
  }, [active, setUnsaved])

  useEffect(() => {
    if (!active) return
    // 한 번 나가겠다고 답하면 같은 이동을 다시 묻지 않는다.
    let leaving = false
    const confirmLeave = () => {
      leaving ||= window.confirm(message)
      return leaving
    }

    const onClick = (event: MouseEvent) => {
      if (
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return
      }
      const link =
        event.target instanceof Element
          ? event.target.closest<HTMLAnchorElement>('a[href]')
          : null
      if (!link || link.target === '_blank' || link.hasAttribute('download')) {
        return
      }
      // 다른 사이트로 가는 링크는 beforeunload가 묻고, 같은 페이지 안의 이동은 입력을 잃지 않는다.
      if (
        link.origin !== location.origin ||
        (link.pathname === location.pathname && link.hash)
      ) {
        return
      }
      if (!confirmLeave()) {
        event.preventDefault()
        event.stopPropagation()
      }
    }
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!leaving) event.preventDefault()
    }
    // 클라이언트 라우터의 뒤로 가기는 beforeunload를 부르지 않는다. Navigation API가 있는 브라우저에서만 막을 수 있다.
    const onNavigate = (event: NavigateEvent) => {
      if (
        event.navigationType === 'traverse' &&
        event.cancelable &&
        !confirmLeave()
      ) {
        event.preventDefault()
      }
    }
    const navigation = 'navigation' in window ? window.navigation : null

    // React는 document에서 링크 클릭을 처리하므로 그보다 먼저 듣는다.
    window.addEventListener('click', onClick, true)
    window.addEventListener('beforeunload', onBeforeUnload)
    navigation?.addEventListener('navigate', onNavigate)
    return () => {
      window.removeEventListener('click', onClick, true)
      window.removeEventListener('beforeunload', onBeforeUnload)
      navigation?.removeEventListener('navigate', onNavigate)
    }
  }, [active, message])
}
