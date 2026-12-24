/** 수집 API가 받는 배치의 검증 규칙. 공개 엔드포인트라 모든 문자열과 숫자에 상한을 둔다. */
import 'server-only'

import { z } from 'zod'
import { MAX_BATCH_EVENTS } from '@/lib/analytics/constants'
import { WEB_VITAL_NAMES } from '@/lib/analytics/events'

// Postgres는 대소문자가 다른 UUID를 같은 행으로 본다. 저장할 때 id 순서로 잠그므로 표기를 하나로 맞춘다.
const uuid = z.uuid().toLowerCase()
// 경과 시간 상한(5분)은 저장할 때 자른다. 여기서는 터무니없는 값만 거절한다.
const ageMs = z
  .number()
  .int()
  .min(0)
  .max(24 * 60 * 60 * 1000)
// 제어 문자(줄바꿈, NUL, ESC, 유니코드 줄 구분자)는 로그 줄을 위조하거나 DB 저장을 실패시킨다.
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/
const CONTROL_RUNS = new RegExp(`${CONTROL_CHARACTERS.source}+`, 'g')

// 브라우저가 보내는 경로는 퍼센트 인코딩돼 있어 제어 문자가 없다.
const path = z
  .string()
  .startsWith('/')
  .max(512)
  .refine((value) => !CONTROL_CHARACTERS.test(value))
/** 자유 텍스트. 제어 문자는 공백으로 바꾼 뒤 앞뒤 공백을 떼고 길이를 본다. */
const text = (max: number) =>
  z
    .string()
    .overwrite((value) => value.replace(CONTROL_RUNS, ' ').trim())
    .min(1)
    .max(max)
const screenSize = z.number().int().min(0).max(20_000)

const base = { ageMs, pageViewId: uuid, sessionId: uuid }

const pageViewSchema = z.object({
  ...base,
  type: z.literal('page_view'),
  visitorId: uuid,
  isNewVisitor: z.boolean(),
  isSessionStart: z.boolean(),
  sequence: z.number().int().min(1).max(10_000),
  path,
  title: text(300).optional(),
  referrer: text(1024).optional(),
  utm: z
    .object({
      source: text(200).optional(),
      medium: text(200).optional(),
      campaign: text(200).optional(),
      term: text(200).optional(),
      content: text(200).optional(),
    })
    .optional(),
  screenWidth: screenSize.optional(),
  screenHeight: screenSize.optional(),
  language: text(35).optional(),
  timezone: text(64).optional(),
  isNotFound: z.boolean(),
})

const engagementSchema = z.object({
  ...base,
  type: z.literal('engagement'),
  engagementMs: z
    .number()
    .int()
    .min(0)
    .max(24 * 60 * 60 * 1000),
  maxScrollPercent: z.number().int().min(0).max(100),
})

const clickSchema = z.object({
  ...base,
  type: z.literal('click'),
  path,
  kind: z.enum(['outbound', 'download', 'contact', 'cta']),
  label: text(100).optional(),
  // 메일 주소와 전화번호는 개인정보라 받지 않는다. 어떤 종류의 연락처를 눌렀는지만 남긴다.
  targetUrl: text(1024)
    .overwrite((value) => {
      const scheme = /^(mailto|tel):/i.exec(value)
      return scheme ? `${scheme[1]!.toLowerCase()}:` : value
    })
    .optional(),
})

const webVitalSchema = z.object({
  ...base,
  type: z.literal('web_vital'),
  path,
  metric: z.enum(WEB_VITAL_NAMES),
  value: z.number().min(0).max(600_000),
  rating: z.enum(['good', 'needs-improvement', 'poor']),
})

/** 한 번에 받는 이벤트 묶음. 트래커는 20개를 넘기면 여러 배치로 나눠 보낸다. */
export const analyticsBatchSchema = z.object({
  events: z
    .array(
      z.discriminatedUnion('type', [
        pageViewSchema,
        engagementSchema,
        clickSchema,
        webVitalSchema,
      ])
    )
    .min(1)
    .max(MAX_BATCH_EVENTS),
})

export type ParsedAnalyticsEvent = z.infer<
  typeof analyticsBatchSchema
>['events'][number]

export type ParsedPageView = z.infer<typeof pageViewSchema>
