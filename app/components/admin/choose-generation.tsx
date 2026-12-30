import AdminGenerationScopeSwitchButton from '@/app/components/admin/admin-generation-scope-switch-button'
import type { AdminMessages } from '@/lib/admin-i18n'
import type { AdminGenerationOption } from '@/lib/server/admin-generation-scope'

/** 현재 범위가 기수 하나가 아니면 등록할 기수를 이 자리에서 고르게 한다. */
export default function ChooseGeneration({
  t,
  options,
}: {
  t: AdminMessages
  options: AdminGenerationOption[]
}) {
  if (options.length === 0) {
    return <p className={'admin-panel'}>{t.noAccessibleGenerations}</p>
  }
  return (
    <div className={'admin-panel flex flex-col gap-4'}>
      <div className={'flex flex-col gap-1'}>
        <h2 className={'type-title text-ink'}>{t.chooseGeneration}</h2>
        <p className={'type-body-sm text-ink-muted'}>
          {t.chooseGenerationHint}
        </p>
      </div>
      <div className={'flex flex-wrap gap-2'}>
        {options.map((option) => (
          <AdminGenerationScopeSwitchButton
            key={option.id}
            scopeValue={String(option.id)}
            className={'admin-btn-secondary'}
          >
            {option.name}
          </AdminGenerationScopeSwitchButton>
        ))}
      </div>
    </div>
  )
}
