'use client'

import { useEffect, useRef } from 'react'

/** 버튼으로 고르는 값을 폼에 싣는 숨은 입력. React가 값을 바꾸면 브라우저 이벤트가 없으므로,
 * 폼이 빠진 항목과 바뀐 내용을 다시 계산하도록 `input` 이벤트를 직접 보낸다. */
export default function HiddenValue({
  name,
  value,
}: {
  name: string
  value: string
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const announced = useRef(value)

  useEffect(() => {
    if (announced.current === value) return
    announced.current = value
    inputRef.current?.dispatchEvent(new Event('input', { bubbles: true }))
  }, [value])

  return <input ref={inputRef} hidden readOnly name={name} value={value} />
}
