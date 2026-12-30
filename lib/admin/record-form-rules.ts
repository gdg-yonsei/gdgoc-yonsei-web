// 세션·프로젝트 폼이 저장 전에 스스로 확인하는 규칙이다. 기준은 `lib/validations`의 zod 스키마이고, 브라우저에
// zod를 보내지 않으려고 같은 상한(`limits.ts`)으로 다시 쓴다. 둘이 어긋나면 record-form-rules.test.ts가 실패한다.
import type { AdminMessageKey } from '@/lib/admin-i18n'
import { sessionWallClockNow } from '@/lib/format/datetime'
import { isHttpUrl } from '@/lib/safe-url'
import {
  MAX_BODY_LENGTH,
  MAX_CAPACITY,
  MAX_IMAGES,
  MAX_PEOPLE,
  MAX_SESSION_INSTANT,
  MAX_SUMMARY_LENGTH,
  MAX_TITLE_LENGTH,
  MAX_URL_LENGTH,
  MIN_SESSION_INSTANT,
} from '@/lib/validations/limits'
import { hasEmphasisFlood } from '@/lib/validations/markdown'

export type FieldProblem = {
  key: AdminMessageKey
  /** 값이 없는 필수 항목. 저장을 누르기 전에는 칸 옆에 오류로 보이지 않는다. */
  missing?: true
  max?: number
}

/** 폼 필드 이름마다 문제 하나. 문제가 없는 필드는 키가 없다. */
export type FieldProblems = Record<string, FieldProblem>

type Check = FieldProblem | undefined

const missing = (key: AdminMessageKey): FieldProblem => ({ key, missing: true })

function read(formData: FormData, name: string): string {
  const value = formData.get(name)
  return typeof value === 'string' ? value.trim() : ''
}

/** 숨은 입력에 담긴 JSON 배열의 길이. */
function listLength(formData: FormData, name: string): number {
  try {
    const parsed: unknown = JSON.parse(read(formData, name) || '[]')
    return Array.isArray(parsed) ? parsed.length : 0
  } catch {
    return 0
  }
}

/** `datetime-local` 값. 세션 시각은 서울 벽시계를 UTC 라벨로 다룬다. */
function readWallClock(formData: FormData, name: string): Date | null {
  const value = read(formData, name)
  if (!value) return null
  const date = new Date(`${value}Z`)
  return Number.isNaN(date.getTime()) ? null : date
}

function checkText(formData: FormData, name: string, max: number): Check {
  const value = read(formData, name)
  if (!value) return missing('fieldRequired')
  // 브라우저는 줄바꿈을 CRLF로 보내므로 서버가 세는 길이는 화면보다 줄마다 하나씩 길다.
  const sent = value.replace(/\r?\n/g, '\r\n')
  return sent.length > max ? { key: 'fieldTooLong', max } : undefined
}

function checkBody(formData: FormData, name: string): Check {
  return (
    checkText(formData, name, MAX_BODY_LENGTH) ??
    (hasEmphasisFlood(read(formData, name))
      ? { key: 'fieldEmphasisFlood' }
      : undefined)
  )
}

function checkUrl(formData: FormData, name: string): Check {
  const value = read(formData, name)
  if (!value) return undefined
  if (value.length > MAX_URL_LENGTH) {
    return { key: 'fieldTooLong', max: MAX_URL_LENGTH }
  }
  return isHttpUrl(value) ? undefined : { key: 'fieldUrl' }
}

function checkCount(formData: FormData, name: string, max: number): Check {
  return listLength(formData, name) > max
    ? { key: 'fieldTooMany', max }
    : undefined
}

function checkDate(formData: FormData, name: string): Check {
  const date = readWallClock(formData, name)
  if (!date) return missing('fieldRequired')
  return date < MIN_SESSION_INSTANT || date > MAX_SESSION_INSTANT
    ? { key: 'fieldDateRange' }
    : undefined
}

function checkEnd(formData: FormData): Check {
  const start = readWallClock(formData, 'startAt')
  const end = readWallClock(formData, 'endAt')
  return (
    checkDate(formData, 'endAt') ??
    (start && end && start >= end ? { key: 'fieldEndAfterStart' } : undefined)
  )
}

function checkCapacity(formData: FormData): Check {
  const value = read(formData, 'maxCapacity')
  if (!value) return missing('fieldRequired')
  const capacity = Number(value)
  return Number.isInteger(capacity) && capacity >= 1 && capacity <= MAX_CAPACITY
    ? undefined
    : { key: 'fieldCapacity', max: MAX_CAPACITY }
}

const chosen = (formData: FormData, name: string): Check =>
  read(formData, name) ? undefined : missing('fieldChoose')

function collect(checks: Record<string, Check>): FieldProblems {
  return Object.fromEntries(
    Object.entries(checks).filter(
      (entry): entry is [string, FieldProblem] => entry[1] !== undefined
    )
  )
}

/** 키의 순서가 화면의 순서다. 저장 막대와 첫 오류로 이동하는 순서가 이 순서를 따른다. */
export function checkSessionForm(formData: FormData): FieldProblems {
  return collect({
    nameKo: checkText(formData, 'nameKo', MAX_TITLE_LENGTH),
    name: checkText(formData, 'name', MAX_TITLE_LENGTH),
    type: chosen(formData, 'type'),
    category: chosen(formData, 'category'),
    startAt: checkDate(formData, 'startAt'),
    endAt: checkEnd(formData),
    locationKo: checkText(formData, 'locationKo', MAX_TITLE_LENGTH),
    location: checkText(formData, 'location', MAX_TITLE_LENGTH),
    partId: chosen(formData, 'partId'),
    maxCapacity: checkCapacity(formData),
    participantId: checkCount(formData, 'participantId', MAX_PEOPLE),
    descriptionKo: checkBody(formData, 'descriptionKo'),
    description: checkBody(formData, 'description'),
    contentImages: checkCount(formData, 'contentImages', MAX_IMAGES),
  })
}

/** 키의 순서가 화면의 순서다. */
export function checkProjectForm(formData: FormData): FieldProblems {
  return collect({
    nameKo: checkText(formData, 'nameKo', MAX_TITLE_LENGTH),
    name: checkText(formData, 'name', MAX_TITLE_LENGTH),
    descriptionKo: checkText(formData, 'descriptionKo', MAX_SUMMARY_LENGTH),
    description: checkText(formData, 'description', MAX_SUMMARY_LENGTH),
    participants: listLength(formData, 'participants')
      ? checkCount(formData, 'participants', MAX_PEOPLE)
      : missing('fieldAddMember'),
    repoUrl: checkUrl(formData, 'repoUrl'),
    demoUrl: checkUrl(formData, 'demoUrl'),
    contentKo: checkBody(formData, 'contentKo'),
    content: checkBody(formData, 'content'),
    mainImage: read(formData, 'mainImage')
      ? undefined
      : missing('fieldAddImage'),
    contentImages: listLength(formData, 'contentImages')
      ? checkCount(formData, 'contentImages', MAX_IMAGES)
      : missing('fieldAddImage'),
  })
}

/** 저장 막대에 보일, 막지는 않지만 저장 전에 알아야 할 일. */
export type RecordNote = {
  key: AdminMessageKey
  tone: 'info' | 'warning'
  /** 누르면 이동할 필드. */
  field?: string
  values?: Record<string, number>
}

/** 저장하면 새 세션 알림 메일이 나가는지. `createSession`의 발송 조건과 같아야 한다. */
function sendsNewSessionMail(formData: FormData): boolean {
  const end = readWallClock(formData, 'endAt')
  return (
    formData.get('internalOpen') === 'true' &&
    end !== null &&
    end > sessionWallClockNow()
  )
}

export function sessionNotes(
  formData: FormData,
  { isNew, wasPublished }: { isNew: boolean; wasPublished: boolean }
): RecordNote[] {
  const notes: RecordNote[] = []
  const participants = listLength(formData, 'participantId')
  const capacity = Number(read(formData, 'maxCapacity'))
  const end = readWallClock(formData, 'endAt')

  if (isNew && sendsNewSessionMail(formData)) {
    notes.push({ key: 'noteSessionMail', tone: 'info' })
  }
  if (!wasPublished && formData.get('displayOnWebsite') === 'true') {
    notes.push({ key: 'noteSessionPublished', tone: 'info' })
  }
  if (capacity >= 1 && participants > capacity) {
    notes.push({
      key: 'noteOverCapacity',
      tone: 'warning',
      field: 'participantId',
      values: { participants, capacity },
    })
  }
  if (!isNew && end && end <= sessionWallClockNow()) {
    if (listLength(formData, 'contentImages') === 0) {
      notes.push({
        key: 'noteEndedNoImages',
        tone: 'info',
        field: 'contentImages',
      })
    }
    if (participants === 0) {
      notes.push({
        key: 'noteEndedNoParticipants',
        tone: 'info',
        field: 'participantId',
      })
    }
  }
  return notes
}
