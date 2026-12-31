// 업로드 응답 상태·모양을 검증해 403·400 오류나 잘못된 URL을 폼에 성공값으로 넘기지 않는다.
import {
  METADATA_STRIPPED_MIME_TYPES,
  stripImageMetadata,
} from '@/lib/image-metadata'
import { toPublicImageUrl } from '@/lib/image-url'

/** 업로드 실패. `status`가 있으면 업로드 API가 돌려준 HTTP 상태다. */
export class ImageUploadError extends Error {
  readonly status: number | undefined

  constructor(message: string, options?: { status?: number; cause?: unknown }) {
    super(message, options?.cause ? { cause: options.cause } : undefined)
    this.name = 'ImageUploadError'
    this.status = options?.status
  }
}

interface PresignedUpload {
  uploadUrl: string
  fileName: string
  /** 서버가 URL에 서명한 Content-Type. PUT에 그대로 보내야 R2가 받는다. */
  contentType: string
}

// 업로드 API 실패 본문은 { error: string } 형태다.
async function readErrorMessage(response: Response) {
  const body: unknown = await response.json().catch(() => null)

  if (
    typeof body === 'object' &&
    body !== null &&
    'error' in body &&
    typeof body.error === 'string'
  ) {
    return body.error
  }

  return `Upload API responded with ${response.status}`
}

// 예상 밖의 응답이 undefined URL로 조용히 넘어가지 않도록 사전 서명 응답을 검증한다.
function assertPresignedUpload(value: unknown): PresignedUpload {
  if (
    typeof value === 'object' &&
    value !== null &&
    'uploadUrl' in value &&
    'fileName' in value &&
    'contentType' in value &&
    typeof value.uploadUrl === 'string' &&
    typeof value.fileName === 'string' &&
    typeof value.contentType === 'string'
  ) {
    return {
      uploadUrl: value.uploadUrl,
      fileName: value.fileName,
      contentType: value.contentType,
    }
  }

  throw new ImageUploadError('Upload API returned an unexpected response')
}

async function postJson(url: string, body: unknown): Promise<unknown> {
  let response: Response

  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  } catch (cause) {
    throw new ImageUploadError('Could not reach the upload API', { cause })
  }

  if (!response.ok) {
    throw new ImageUploadError(await readErrorMessage(response), {
      status: response.status,
    })
  }

  return response.json()
}

// URL은 Content-Type과 크기가 서명돼 있다. 브라우저가 파일 크기를 Content-Length로 보낸다.
async function putFile(
  { uploadUrl, contentType }: PresignedUpload,
  file: File
) {
  let response: Response

  try {
    response = await fetch(uploadUrl, {
      method: 'PUT',
      body: file,
      headers: { 'Content-Type': contentType },
    })
  } catch (cause) {
    throw new ImageUploadError('Could not reach the storage endpoint', {
      cause,
    })
  }

  if (!response.ok) {
    throw new ImageUploadError('Failed to store the uploaded image', {
      status: response.status,
    })
  }
}

// 휴대폰 사진의 EXIF에는 촬영 위치·시각·기기 정보가 있고, 올린 원본은 공개 이미지 주소에서 누구나
// 내려받을 수 있다. 브라우저를 떠나기 전에 EXIF·XMP·IPTC를 뺀다(화질·방향·애니메이션은 그대로다).
// 서명에 크기가 들어가므로 URL 발급을 요청하기 전에 처리해 실제로 올릴 크기를 선언한다.
async function withoutMetadata(file: File): Promise<File> {
  if (!METADATA_STRIPPED_MIME_TYPES.has(file.type)) return file

  const chunks: Uint8Array[] = []
  let size = 0
  try {
    const reader = stripImageMetadata(file.stream()).getReader()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      chunks.push(value)
      size += value.length
    }
  } catch (cause) {
    throw new ImageUploadError('Could not read the image file', { cause })
  }

  // JPEG·PNG는 뺀 것이 있으면 크기가 줄어든다. 크기가 같으면 뺄 것이 없던 파일이므로 원본을 그대로 쓴다.
  // WebP·AVIF는 같은 크기로 덮어쓰므로 크기로 알 수 없다.
  const shrinks = file.type === 'image/jpeg' || file.type === 'image/png'
  if (shrinks && size === file.size) return file

  return new File(chunks as BlobPart[], file.name, {
    type: file.type,
    lastModified: file.lastModified,
  })
}

// 서버는 확장자로 형식을 정하고 이 값들이 그와 맞는지, 크기가 한도 안인지 확인한다.
function describeFile(file: File) {
  return { fileName: file.name, type: file.type, size: file.size }
}

/**
 * 저장소의 응답을 받지 못해 저장됐는지 모르는 업로드. 같은 파일을 다시 올리면 같은 주소에 덮어쓴다. 새 주소를 받으면
 * 같은 사진이 두 번 저장될 수 있다.
 */
const unconfirmed = new WeakMap<
  File,
  { request: string; upload: PresignedUpload; expiresAt: number }
>()
/** 주소는 발급한 뒤 15분 동안 쓸 수 있다. 그보다 조금 짧게 잡는다. */
const REUSE_MS = 14 * 60 * 1000

async function uploadOne(
  apiUrl: string,
  original: File,
  extra: Record<string, string> = {}
): Promise<string> {
  const file = await withoutMetadata(original)
  const body = { ...extra, ...describeFile(file) }
  const request = JSON.stringify([apiUrl, body])
  const known = unconfirmed.get(original)
  unconfirmed.delete(original)
  const issued =
    known?.request === request && known.expiresAt > Date.now()
      ? known
      : {
          request,
          expiresAt: Date.now() + REUSE_MS,
          upload: assertPresignedUpload(await postJson(apiUrl, body)),
        }

  try {
    await putFile(issued.upload, file)
  } catch (error) {
    if (error instanceof ImageUploadError && error.status === undefined) {
      unconfirmed.set(original, issued)
    }
    throw error
  }

  return toPublicImageUrl(issued.upload.fileName)
}

// baseUrl은 사전 서명 URL을 발급하는 API 경로다.
export function uploadSingleImage(
  baseUrl: string,
  original: File
): Promise<string> {
  return uploadOne(baseUrl, original)
}

export function uploadProfileImage(
  memberId: string,
  original: File
): Promise<string> {
  return uploadOne('/api/admin/members/profile-image', original, { memberId })
}

// 여러 이미지의 공개 URL은 입력 순서대로 반환한다.
export async function uploadMultipleImages(
  baseUrl: string,
  originals: readonly File[]
): Promise<string[]> {
  // 한 장이 200MB까지라 동시에 읽지 않고 한 장씩 처리한다.
  const files: File[] = []
  for (const original of originals) files.push(await withoutMetadata(original))
  const body: unknown = await postJson(baseUrl, {
    images: files.map(describeFile),
  })

  const uploads =
    typeof body === 'object' && body !== null && 'uploadUrls' in body
      ? body.uploadUrls
      : null

  if (!Array.isArray(uploads) || uploads.length !== files.length) {
    throw new ImageUploadError(
      'Upload API did not return a URL for every image'
    )
  }

  const presignedUploads = uploads.map(assertPresignedUpload)

  await Promise.all(
    files.map((file, index) => putFile(presignedUploads[index]!, file))
  )

  return presignedUploads.map((upload) => toPublicImageUrl(upload.fileName))
}
