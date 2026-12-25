'use client'

/** 요청 하나의 확정·거절 버튼. 처리에 실패한 요청은 다시 쓸 수 없으므로 이유만 남기고 버튼을 치운다. */
import { useActionState } from 'react'
import { useFormStatus } from 'react-dom'
import {
  decideMcpRequestAction,
  type McpRequestDecisionState,
} from '@/app/(admin)/admin/mcp/requests/actions'
import { useAdminI18n } from '@/app/components/admin/admin-i18n-provider'

const initialState: McpRequestDecisionState = { error: '' }

function DecisionButtons({
  canConfirm,
  destructive,
  label,
}: {
  canConfirm: boolean
  destructive: boolean
  label: string
}) {
  const { pending } = useFormStatus()
  const { messages: t } = useAdminI18n()

  return (
    <div className={'flex flex-wrap items-center gap-2'}>
      {canConfirm && (
        <button
          type={'submit'}
          name={'decision'}
          value={'confirm'}
          className={destructive ? 'admin-btn-danger' : 'admin-btn-primary'}
          disabled={pending}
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
  canConfirm,
  destructive,
  label,
}: {
  requestId: string
  /** 대상이 없거나 권한이 바뀌어 실행할 수 없는 요청은 거절만 할 수 있다. */
  canConfirm: boolean
  destructive: boolean
  /** 보조 기기가 여러 요청의 버튼을 구분할 수 있게 붙이는 작업과 대상 이름. */
  label: string
}) {
  const [state, formAction] = useActionState(
    decideMcpRequestAction,
    initialState
  )

  return (
    <form action={formAction} className={'flex flex-col gap-2'}>
      <input type={'hidden'} name={'requestId'} value={requestId} />
      {state.error ? (
        <p role={'alert'} className={'text-danger type-body-sm'}>
          {state.error}
        </p>
      ) : (
        <DecisionButtons
          canConfirm={canConfirm}
          destructive={destructive}
          label={label}
        />
      )}
    </form>
  )
}
