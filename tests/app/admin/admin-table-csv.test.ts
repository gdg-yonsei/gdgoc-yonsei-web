import { afterEach, describe, expect, it, vi } from 'vitest'
import { downloadCsv } from '@/app/(admin)/admin/_lib/admin-table-client'

function readBlob(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () =>
      resolve(typeof reader.result === 'string' ? reader.result : '')
    reader.onerror = () => reject(new Error('Could not read the CSV blob'))
    reader.readAsText(blob)
  })
}

async function exportedCsv(rows: Parameters<typeof downloadCsv>[0]['rows']) {
  const createObjectURL = vi.fn((blob: Blob) => {
    void blob
    return 'blob:csv'
  })
  vi.stubGlobal('URL', { createObjectURL, revokeObjectURL: vi.fn() })
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})

  downloadCsv({ filenamePrefix: 'members', headers: ['Name', 'Count'], rows })

  return readBlob(createObjectURL.mock.calls[0]![0])
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('downloadCsv', () => {
  // 멤버가 자기 이름을 수식으로 저장하면, 표를 내려받은 운영진의 스프레드시트에서 실행된다.
  it.each(['=', '+', '-', '@', '\t', '\r'])(
    'neutralises a cell that starts with %j so it is not run as a formula',
    async (start) => {
      const payload = `${start}HYPERLINK("https://evil.example","Kim")`
      const csv = await exportedCsv([[payload, 3]])

      expect(csv).toContain(`"'${payload.replaceAll('"', '""')}"`)
    }
  )

  it('leaves ordinary text and numbers as they are', async () => {
    const csv = await exportedCsv([['Kim "MJ" Minji', -3]])

    expect(csv).toContain('"Kim ""MJ"" Minji","-3"')
  })
})
