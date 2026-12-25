/**
 * `/_next/image`. 화면이 쓰는 크기로 줄인 이미지를 준다. Cloudflare의 이미지 변환은 원본과 크기의 조합마다 돈이 들고
 * `/cdn-cgi/image`는 누구나 아무 조합이나 시킬 수 있으므로, 여기서 우리가 쓰는 크기와 실제로 있는 원본만 받는다.
 * 존 설정을 켜지 않아도 된다. 줄인 결과는 Cloudflare가 캐시한다.
 */
import 'server-only'

import { env } from 'cloudflare:workers'
import { eq, like, or } from 'drizzle-orm'
import { db } from '@/db'
import { users } from '@/db/schema/users'
import { logger } from '@/lib/server/logger'
import {
  IMAGE_QUALITY,
  IMAGE_WIDTHS,
  isSiteImageUrl,
  transformedImageUrl,
} from '@/lib/image-url'

// 업로드마다 주소가 달라 오래 두어도 된다. 옛 Next 서버와 같은 값이다.
const CACHE_CONTROL = 'public, max-age=2678400, must-revalidate'
const PARAMETERS = ['q', 'url', 'w']

/** 있는 것으로 확인한 원본. 없다는 답은 기억하지 않는다. 방금 올린 이미지일 수 있다. */
const found = new Set<string>()
const MAX_FOUND = 5_000

// Cloudflare는 이 주소로 외부 이미지를 달라는 요청에 이미지나 text/plain이 아닌 응답을 403으로 바꾼다. 형식이 없으면
// 원본으로 돌려보내는 응답도 막힌다.
const refuse = (status: number) =>
  new Response(null, {
    status,
    headers: { 'Cache-Control': 'no-store', 'Content-Type': 'text/plain' },
  })

/**
 * 원본 하나에 주소도 하나만 받는다. `a`를 `%61`로 적거나 `/x/../`를 끼우면 같은 이미지를 다른 원본으로 세어 변환을 계속
 * 새로 시킬 수 있다.
 */
function isCanonical(src: string): boolean {
  try {
    const { href, pathname } = new URL(src, 'https://site.invalid')
    return (
      src === (src.startsWith('/') ? pathname : href) &&
      !src.includes('#') &&
      encodeURI(decodeURI(pathname)) === pathname
    )
  } catch {
    return false
  }
}

/** 회원 누군가의 프로필 사진인지. GitHub 사진은 저장된 값의 쿼리가 제각각이라 계정 번호로 찾는다. */
async function isMemberPhoto(src: string): Promise<boolean> {
  const github =
    /^(https:\/\/avatars\.githubusercontent\.com\/u\/\d+)\?v=4$/.exec(src)?.[1]
  const [user] = await db
    .select({ id: users.id })
    .from(users)
    .where(
      github
        ? or(eq(users.image, github), like(users.image, `${github}?%`))
        : eq(users.image, src)
    )
    .limit(1)
  return user !== undefined
}

async function exists(src: string): Promise<boolean> {
  if (found.has(src)) return true
  if (src.startsWith('/')) {
    const file = await env.ASSETS.fetch(
      new URL(src, 'https://assets.local').href
    )
    await file.body?.cancel()
    if (!file.ok) return false
  } else if (isSiteImageUrl(src)) {
    const upload = await fetch(src, { method: 'HEAD', redirect: 'manual' })
    if (!upload.ok) return false
  } else if (!(await isMemberPhoto(src))) {
    return false
  }
  if (found.size >= MAX_FOUND) found.clear()
  found.add(src)
  return true
}

function readableFormat(accept: string): 'avif' | 'webp' | undefined {
  if (accept.includes('image/avif')) return 'avif'
  if (accept.includes('image/webp')) return 'webp'
  return undefined
}

function resize(src: string, width: number, request: Request) {
  const format = readableFormat(request.headers.get('accept') ?? '')
  return fetch(new URL(src, request.url).href, {
    cf: {
      image: {
        width,
        quality: IMAGE_QUALITY,
        fit: 'scale-down',
        metadata: 'none',
        ...(format && { format }),
      },
    },
  } as RequestInit)
}

/**
 * 월 한도를 넘겼거나, 줄일 수 없는 파일이거나, 원본에 닿지 못했을 때. 우리 이미지는 원본을 준다. Google과 GitHub으로는
 * 돌려보내지 않는다. 방문자의 IP를 보게 된다.
 */
function withoutResizing(src: string): Response {
  if (!isSiteImageUrl(src)) return refuse(502)
  const original = refuse(302)
  original.headers.set('Location', src)
  return original
}

export async function resizedImage(request: Request): Promise<Response> {
  if (!['GET', 'HEAD'].includes(request.method)) return refuse(405)

  const { searchParams } = new URL(request.url)
  const src = searchParams.get('url') ?? ''
  const width = IMAGE_WIDTHS.find(
    (allowed) => allowed.toString() === searchParams.get('w')
  )
  if (
    [...searchParams.keys()].sort().join() !== PARAMETERS.join() ||
    searchParams.get('q') !== IMAGE_QUALITY.toString() ||
    !width ||
    !transformedImageUrl(src, width) ||
    !isCanonical(src)
  ) {
    return refuse(400)
  }
  let image: Response
  try {
    if (!(await exists(src))) return refuse(404)
    image = await resize(src, width, request)
  } catch (error) {
    logger.error('images.resize', error)
    return withoutResizing(src)
  }
  if (!image.ok) {
    await image.body?.cancel()
    return withoutResizing(src)
  }
  return new Response(image.body, {
    headers: {
      'Content-Type': image.headers.get('content-type') ?? '',
      'Cache-Control': CACHE_CONTROL,
      Vary: 'Accept',
      'Content-Security-Policy':
        "script-src 'none'; frame-src 'none'; sandbox;",
      'X-Content-Type-Options': 'nosniff',
    },
  })
}
