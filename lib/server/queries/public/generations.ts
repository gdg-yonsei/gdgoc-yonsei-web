// 두 언어 필드를 한 공유 캐시에 담고 두 언어 태그를 모두 붙인다. React cache는 요청 내 중복만 합친다.
import 'server-only'

import { connection } from 'next/server'
import { cache } from 'react'
import { db } from '@/db'
import { generations } from '@/db/schema/generations'
import {
  cacheQuery,
  forEachPublicLocale,
  generationListTag,
} from '@/lib/server/cache'
import { publicCachePolicy } from '@/lib/server/cache/policy'
import { asc } from 'drizzle-orm'

function readGenerationSummaries() {
  return db
    .select({
      id: generations.id,
      name: generations.name,
      startDate: generations.startDate,
      endDate: generations.endDate,
    })
    .from(generations)
    .orderBy(asc(generations.startDate))
}

async function getSharedGenerationSummaries() {
  'use cache: remote'

  cacheQuery(
    publicCachePolicy.generationIndex,
    forEachPublicLocale((locale) => [generationListTag(locale)])
  )

  return readGenerationSummaries()
}

const getGenerationSummariesForRequest = cache(() =>
  getSharedGenerationSummaries()
)

export function getGenerationSummaries() {
  return getGenerationSummariesForRequest()
}

/**
 * 기수 페이지가 쓰는 기수와 전체 기수 목록. 없는 기수면 `null`.
 * 캐시된 목록은 prerender 때의 값이 남아 있을 수 있어, 거기에 없으면 요청 시점에 DB를 직접 읽는다.
 * 그러지 않으면 빌드 뒤에 만든 기수의 페이지가 404가 된다. 없는 기수의 URL은 `proxy.ts`가 먼저 막는다.
 */
export const findGeneration = cache(async (generationName: string) => {
  let generations = await getGenerationSummaries()
  let current = generations.find(({ name }) => name === generationName)

  if (!current) {
    await connection()
    generations = await readGenerationSummaries()
    current = generations.find(({ name }) => name === generationName)
  }

  return current ? { current, generations } : null
})
