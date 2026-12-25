/**
 * 사이트의 모든 이미지. next/image와 같은 srcset·sizes·지연 로딩을 만들고, 크기 조절과 AVIF·WebP 변환은 Cloudflare가
 * 방문자 가까이에서 한다(/cdn-cgi/image). vinext의 next/image는 Worker에서 외부 이미지를 줄이지 않고, loader를 주면
 * srcset을 만들지 않는다. 훅이 없어 서버와 클라이언트 컴포넌트에서 모두 쓸 수 있고 클라이언트 코드도 보내지 않는다.
 */
import type { ComponentPropsWithoutRef, CSSProperties } from 'react'
import { preload as preloadResource } from 'react-dom'
import { transformedImageUrl } from '@/lib/image-url'

// Next의 기본값과 같다.
const DEVICE_SIZES = [640, 750, 828, 1080, 1200, 1920, 2048, 3840]
const ALL_SIZES = [32, 48, 64, 96, 128, 256, 384, ...DEVICE_SIZES]

const FILL_STYLE: CSSProperties = {
  position: 'absolute',
  height: '100%',
  width: '100%',
  left: 0,
  top: 0,
  right: 0,
  bottom: 0,
}

export type SiteImageProps = Omit<
  ComponentPropsWithoutRef<'img'>,
  'src' | 'srcSet' | 'alt' | 'width' | 'height'
> & {
  src: string
  alt: string
  /** 첫 화면의 큰 이미지. 지연 로딩하지 않고 브라우저가 먼저 받게 한다. */
  preload?: boolean
} & (
    | { fill: true; width?: never; height?: never }
    | { fill?: false; width: number; height: number }
  )

/** 받을 수 있는 너비들. 고정 크기는 1배·2배 화면용 둘, 나머지는 `sizes`의 가장 작은 vw 이상을 모두 준다. */
function candidateWidths(width: number | undefined, sizes: string | undefined) {
  if (sizes) {
    const percents = [...sizes.matchAll(/(^|\s)(1?\d?\d)vw/g)].map((match) =>
      Number(match[2])
    )
    if (percents.length === 0) return ALL_SIZES
    const smallest = DEVICE_SIZES[0]! * Math.min(...percents) * 0.01
    return ALL_SIZES.filter((size) => size >= smallest)
  }
  if (!width) return DEVICE_SIZES
  return [
    ...new Set(
      [width, width * 2].map(
        (wanted) => ALL_SIZES.find((size) => size >= wanted) ?? 3840
      )
    ),
  ]
}

function sources(
  src: string,
  width: number | undefined,
  sizes: string | undefined
) {
  // 미리보기(blob:, data:)는 브라우저 안에만 있고, SVG는 줄일 것이 없다.
  if (/^(blob:|data:)/.test(src) || /^\/.*\.svg$/.test(src)) return { src }

  const candidates = candidateWidths(width, sizes)
  const urls = candidates.map((size) => transformedImageUrl(src, size))
  const largest = urls.at(-1)
  // 허용 목록 밖의 주소는 요청하지 않는다. 그 호스트가 방문자의 IP를 보게 된다.
  if (!largest) return {}

  const byDensity = !sizes && width !== undefined
  return {
    src: largest,
    srcSet: urls
      .map(
        (url, i) => `${url} ${byDensity ? `${i + 1}x` : `${candidates[i]}w`}`
      )
      .join(', '),
    sizes: byDensity ? undefined : (sizes ?? '100vw'),
  }
}

export default function SiteImage({
  src,
  alt,
  width,
  height,
  fill,
  sizes,
  preload,
  style,
  loading = preload ? undefined : 'lazy',
  ...rest
}: SiteImageProps) {
  const source = sources(src, width, sizes)
  if (preload && source.src) {
    preloadResource(source.src, {
      as: 'image',
      imageSrcSet: source.srcSet,
      imageSizes: source.sizes,
    })
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element -- 이 컴포넌트가 next/image를 대신한다.
    <img
      {...rest}
      alt={alt}
      loading={loading}
      width={width}
      height={height}
      decoding="async"
      style={{ ...(fill && FILL_STYLE), color: 'transparent', ...style }}
      sizes={source.sizes}
      srcSet={source.srcSet}
      src={source.src}
    />
  )
}
