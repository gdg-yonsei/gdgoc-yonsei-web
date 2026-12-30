'use client'

import { Dispatch, SetStateAction, useState } from 'react'
import { useAdminI18n } from '@/app/components/admin/admin-i18n-provider'
import { cn } from '@/lib/cn'

function RoleButton({
  role,
  value,
  setRole,
}: {
  role: string
  value: string
  setRole: Dispatch<SetStateAction<string>>
}) {
  return (
    <button
      type={'button'}
      onClick={() => setRole(value)}
      className={cn(
        'admin-btn',
        value === role
          ? 'bg-primary text-on-primary'
          : 'border-hairline bg-surface text-ink hover:bg-canvas border'
      )}
    >
      {value}
    </button>
  )
}

/** `roles`는 지금 사용자가 고를 수 있는 역할이다. 서비스가 저장할 때 다시 확인한다. */
export default function MemberRoleManager({
  userRole,
  roles,
}: {
  userRole: string
  roles: string[]
}) {
  const { t } = useAdminI18n()
  const [role, setRole] = useState<string>(userRole)

  return (
    <div className={'flex flex-col sm:col-span-2'}>
      <p className={'admin-field-label px-0.5'}>{t('role')}</p>
      <input
        name={'role'}
        hidden={true}
        type={'text'}
        value={role}
        readOnly={true}
      />
      <div className={'grid grid-cols-2 gap-2'}>
        {roles.map((value) => (
          <RoleButton key={value} value={value} role={role} setRole={setRole} />
        ))}
      </div>
    </div>
  )
}
