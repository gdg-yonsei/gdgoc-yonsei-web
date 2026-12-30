'use client'

/** 요청 하나의 확정·거절 버튼. 처리에 실패한 요청은 다시 쓸 수 없으므로 이유만 남기고 버튼을 치운다. */
import {
  useActionState,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from 'react'
import { useFormStatus } from 'react-dom'
import {
  decideMcpRequestAction,
  type McpRequestDecisionState,
} from '@/app/(admin)/admin/mcp/requests/actions'
import { useAdminI18n } from '@/app/components/admin/admin-i18n-provider'
import SecondFactorDialog from '@/app/components/admin/second-factor-dialog'
import { cn } from '@/lib/cn'
import { useArmed } from '@/lib/hooks/use-armed'

const initialState: McpRequestDecisionState = { error: '' }

const subscribeToNothing = () => () => undefined

/** 스크립트가 붙었는지. 서버가 만든 HTML에서는 false다. */
function useHydrated(): boolean {
  return useSyncExternalStore(
    subscribeToNothing,
    () => true,
    () => false
  )
}

function DecisionButtons({
  canConfirm,
  confirmRef,
  destructive,
  label,
}: {
  canConfirm: boolean
  confirmRef: RefObject<HTMLButtonElement | null>
  destructive: boolean
  label: string
}) {
  const { pending } = useFormStatus()
  const { messages: t } = useAdminI18n()
  const armed = useArmed()
  // Server Action 폼은 스크립트가 붙기 전에도 제출된다. 그동안은 아래의 대기가 걸리지 않으므로 버튼을 꺼 둔다.
  const hydrated = useHydrated()

  return (
    <div className={'flex flex-wrap items-center gap-2'}>
      {canConfirm && (
        <button
          ref={confirmRef}
          type={'submit'}
          name={'decision'}
          value={'confirm'}
          className={cn(
            destructive ? 'admin-btn-danger' : 'admin-btn-primary',
            !armed && 'cursor-not-allowed opacity-60'
          )}
          disabled={pending || !hydrated}
          aria-disabled={!armed}
          onClick={(event) => {
            if (!armed) event.preventDefault()
          }}
          aria-label={`${t.mcpRequestConfirm}: ${label}`}
        >
          {t.mcpRequestConfirm}
        </button>
      )}
      <button
        type={'submit'}
        name={'decision'}
        value={'reject'}
        className={'admin-btn-secondary'}
        disabled={pending}
        aria-label={`${t.mcpRequestReject}: ${label}`}
      >
        {t.mcpRequestReject}
      </button>
    </div>
  )
}

export default function DecisionForm({
  requestId,
  shown,
  destructive,
  label,
}: {
  requestId: string
  /** 화면에 보인 대상의 지문. 대상이 없거나 권한이 바뀌어 실행할 수 없는 요청은 null이고 거절만 할 수 있다. */
  shown: string | null
  destructive: boolean
  /** 보조 기기가 여러 요청의 버튼을 구분할 수 있게 붙이는 작업과 대상 이름. */
  label: string
}) {
  const [state, formAction] = useActionState(
    decideMcpRequestAction,
    initialState
  )
  const confirmRef = useRef<HTMLButtonElement>(null)
  // 닫거나 마친 확인 요청. 같은 요청으로 창을 다시 열지 않는다.
  const [handled, setHandled] = useState<McpRequestDecisionState | null>(null)
  const secondFactor = handled === state ? undefined : state.secondFactor

  return (
    <>
      <form action={formAction} className={'flex flex-col gap-2'}>
        <input type={'hidden'} name={'requestId'} value={requestId} />
        {shown && <input type={'hidden'} name={'shown'} value={shown} />}
        {state.error ? (
          <p role={'alert'} className={'text-danger type-body-sm'}>
            {state.error}
          </p>
        ) : (
          <DecisionButtons
            canConfirm={shown !== null}
            confirmRef={confirmRef}
            destructive={destructive}
            label={label}
          />
        )}
      </form>
      {secondFactor && (
        <SecondFactorDialog
          purpose={secondFactor.purpose}
          onClose={() => setHandled(state)}
          onVerified={() => {
            setHandled(state)
            // 어느 버튼으로 제출했는지도 값이므로 확정 버튼으로 다시 제출한다.
            confirmRef.current?.form?.requestSubmit(confirmRef.current)
          }}
        />
      )}
    </>
  )
}
