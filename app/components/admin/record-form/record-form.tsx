'use client'

/** 세션·프로젝트 등록과 수정이 함께 쓰는 폼 틀. 빠진 항목과 저장하면 일어날 일을 화면 아래에 늘 보여 주고,
 * 오류는 해당 칸 옆에 모두 보인다. 다른 관리자 폼은 DataForm을 쓴다. */
import {
  createContext,
  useActionState,
  useContext,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react'
import { flushSync } from 'react-dom'
import { unstable_rethrow } from 'next/navigation'
import { useAdminI18n } from '@/app/components/admin/admin-i18n-provider'
import SaveBar from '@/app/components/admin/record-form/save-bar'
import { useLeaveGuard } from '@/app/components/admin/record-form/use-leave-guard'
import type { FieldProblems, RecordNote } from '@/lib/admin/record-form-rules'
import { fillTemplate } from '@/lib/format/text'
import type { ActionError } from '@/lib/server/services/admin/types'

export type RecordFormAction = (
  state: ActionError,
  formData: FormData
) => Promise<ActionError>

const initialState: ActionError = { error: '' }

/** 필드 이름마다 지금 보여 줄 오류 문구. */
const FieldErrorsContext = createContext<Record<string, string>>({})

export function useFieldError(name: string): string | undefined {
  return useContext(FieldErrorsContext)[name]
}

type Snapshot = {
  problems: FieldProblems
  notes: RecordNote[]
  serialized: string
}

/** 필드는 모두 `field-이름` id를 가진 요소로 감싼다. 삭제나 일괄 추가 버튼이 먼저 오는 칸은 갈 곳을 `data-field-focus`로 정한다. */
function focusField(name: string) {
  const field = document.getElementById(`field-${name}`)
  const target =
    field?.querySelector<HTMLElement>('[data-field-focus]') ??
    field?.querySelector<HTMLElement>('input:not([hidden]), textarea')
  target?.focus({ preventScroll: true })
  field?.scrollIntoView({ block: 'center' })
}

export default function RecordForm({
  action,
  labels,
  check,
  notes,
  children,
}: {
  action: RecordFormAction
  /** 오류를 보일 칸이 있는 필드와 그 이름표. */
  labels: Record<string, string>
  check: (formData: FormData) => FieldProblems
  notes: (formData: FormData) => RecordNote[]
  children: ReactNode
}) {
  const { t } = useAdminI18n()
  const [state, formAction, isPending] = useActionState<ActionError, FormData>(
    async (previous, formData) => {
      try {
        return await action(previous, formData)
      } catch (error) {
        // 저장 뒤의 이동과 403은 프레임워크가 처리한다. 연결이 끊긴 실패는 오류 화면 대신 폼에 남겨 입력을 지킨다.
        unstable_rethrow(error)
        return { error: t('recordSaveFailed') }
      }
    },
    initialState
  )
  const formRef = useRef<HTMLFormElement>(null)
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null)
  const [saved, setSaved] = useState<string | null>(null)
  const [attempted, setAttempted] = useState(false)
  const [visited, setVisited] = useState<ReadonlySet<string>>(new Set())
  // 서버 오류는 그 칸을 고치면 사라진다. 새 응답이 오면 처음부터 다시 센다.
  const [edits, setEdits] = useState({ state, names: new Set<string>() })
  const edited = edits.state === state ? edits.names : new Set<string>()
  const focusedState = useRef(state)

  function takeSnapshot(form: HTMLFormElement): Snapshot {
    const formData = new FormData(form)
    return {
      problems: check(formData),
      notes: notes(formData),
      serialized: JSON.stringify([...formData]),
    }
  }

  // 입력 이벤트 없이 값이 바뀌는 때는 처음 그릴 때와 기수를 바꿔 선택지가 달라질 때다.
  // 나갔다 돌아오면 숨겨 둔 화면이 되살아나며 다시 실행되므로, 고친 내용이 있으면 비교 기준을 바꾸지 않는다.
  useEffect(() => {
    if (!formRef.current) return
    const current = takeSnapshot(formRef.current)
    setSnapshot(current)
    if (saved === null || saved === snapshot?.serialized) {
      setSaved(current.serialized)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [children])

  useEffect(() => {
    if (focusedState.current === state) return
    focusedState.current = state
    const [field] = Object.keys(state.fieldErrors ?? {})
    if (field) focusField(field)
  }, [state])

  useLeaveGuard(
    !isPending && snapshot !== null && snapshot.serialized !== saved,
    t('leaveUnsaved')
  )

  const problems = snapshot?.problems ?? {}
  const errors: Record<string, string> = {}
  // 표시한 칸을 모두 고치면 저장 막대의 서버 오류도 사라진다. 칸이 없는 오류는 막대에 함께 보인다.
  const serverErrors = Object.entries(state.fieldErrors ?? {})
  const open = serverErrors.filter(([name]) => !edited.has(name))
  const formErrors =
    serverErrors.length > 0 && open.length === 0 ? [] : [state.error]
  for (const [name, message] of open) {
    if (name in labels) errors[name] = message
    else formErrors.push(message)
  }
  for (const [name, problem] of Object.entries(problems)) {
    if (attempted || (visited.has(name) && !problem.missing)) {
      errors[name] = fillTemplate(
        t(problem.key),
        problem.max === undefined ? {} : { max: problem.max.toLocaleString() }
      )
    }
  }

  function handleInput(event: FormEvent<HTMLFormElement>) {
    const { name } = event.target as HTMLInputElement
    setSnapshot(takeSnapshot(event.currentTarget))
    if (!name) return
    setEdits((current) => {
      const names = new Set(current.state === state ? current.names : [])
      names.add(name)
      // 서버는 저장할 수 없는 본문 이미지도 mainImage 오류로 알린다.
      if (name === 'contentImages') names.add('mainImage')
      return { state, names }
    })
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    const form = event.currentTarget
    const current = takeSnapshot(form)
    const [firstProblem] = Object.keys(current.problems)
    // 이동한 칸을 화면 읽기 프로그램이 읽을 때 오류 문구가 이미 연결돼 있어야 한다.
    flushSync(() => {
      setSnapshot(current)
      setAttempted(true)
    })
    if (firstProblem) {
      event.preventDefault()
      focusField(firstProblem)
    }
  }

  return (
    <FieldErrorsContext value={errors}>
      <form
        ref={formRef}
        action={formAction}
        noValidate
        onInput={handleInput}
        onBlur={(event) => {
          const { name } = event.target as unknown as HTMLInputElement
          if (name) setVisited((current) => new Set(current).add(name))
        }}
        onSubmit={handleSubmit}
        // React는 오류를 돌려준 액션도 끝난 것으로 보고 폼을 비운다. 성공하면 이동하므로 입력값을 지킨다.
        onReset={(event) => event.preventDefault()}
        className={'flex flex-col'}
      >
        <div
          className={
            'border-hairline bg-surface divide-hairline divide-y rounded-xl border [&_:is(input,textarea,select,button,a)]:scroll-mt-20 [&_:is(input,textarea,select,button,a)]:scroll-mb-40'
          }
        >
          {children}
        </div>
        <SaveBar
          error={isPending ? '' : formErrors.join(' ')}
          fields={Object.keys(problems).map((name) => ({
            name,
            label: labels[name] ?? name,
          }))}
          ready={snapshot !== null}
          notes={snapshot?.notes ?? []}
          onJump={focusField}
        />
      </form>
    </FieldErrorsContext>
  )
}
