import GenerationsTableClient from '@/app/(admin)/admin/generations/generations-table-client'
import { getGenerations } from '@/lib/server/fetcher/admin/get-generations'
import { requirePermission } from '@/lib/server/permission/require-permission'

export default async function GenerationsTable() {
  await requirePermission('get', 'generationsPage')
  const generationsData = await getGenerations()

  return <GenerationsTableClient generationsData={generationsData} />
}
