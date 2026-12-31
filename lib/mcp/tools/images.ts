import 'server-only'

import { z } from 'zod'
import { defineTool } from '@/lib/mcp/registry'
import {
  IMAGE_TARGETS,
  MAX_IMAGE_UPLOAD_BYTES,
  completeImageUpload,
  createImageUpload,
  getImageUploadLink,
  importImageFromUrl,
  listUploadedImages,
} from '@/lib/server/services/admin/images'
import { MAX_URL_LENGTH } from '@/lib/validations/limits'

const target = z
  .enum(IMAGE_TARGETS)
  .describe(
    'Where the image will be used: "sessions", "projects", or "users" (profile images).'
  )

// 업로드는 쓰기 권한이 있는 곳이 하나라도 있으면 보인다(대상별 권한은 서비스가 확인).
const gate = [
  { action: 'post', resource: 'sessions' },
  { action: 'post', resource: 'projects' },
  { action: 'put', resource: 'members' },
] as const

const uploadedKey = (data: unknown) =>
  (data as { objectKey?: string } | null)?.objectKey

export const imageTools = [
  defineTool({
    name: 'create_image_upload',
    title: 'Start an image upload',
    description:
      'For clients that can run shell commands. Returns a presigned PUT URL valid for 15 minutes; upload the file there with exactly the returned headers (see curlExample), then call complete_image_upload. Up to 200MB; jpg, jpeg, png, webp, gif or avif (no SVG).',
    scope: 'gyms:write',
    gate: [...gate],
    input: z.object({
      target,
      fileName: z
        .string()
        .max(255)
        .describe('Original file name with extension.'),
      mimeType: z
        .enum([
          'image/jpeg',
          'image/png',
          'image/webp',
          'image/gif',
          'image/avif',
        ])
        .describe('Must match the file extension.'),
      sizeBytes: z
        .number()
        .int()
        .min(1)
        .max(MAX_IMAGE_UPLOAD_BYTES)
        .describe('Exact file size in bytes (max 209715200 = 200MB).'),
    }),
    run: (actor, input) => createImageUpload(actor, input),
    targetId: uploadedKey,
  }),
  defineTool({
    name: 'complete_image_upload',
    title: 'Finish an image upload',
    description:
      'Verifies the uploaded object (size and real image bytes), removes metadata such as EXIF location, and returns its public URL for mainImage/contentImages/profileImage. sizeBytes is the stored size. Invalid files are deleted. On RATE_LIMITED, call again with the same uploadToken. Save the URL in a record within 2 days; unused uploads are deleted.',
    scope: 'gyms:write',
    gate: [...gate],
    input: z.object({
      objectKey: z
        .string()
        .max(512)
        .describe('objectKey from create_image_upload.'),
      uploadToken: z
        .string()
        .max(512)
        .describe('uploadToken from create_image_upload.'),
    }),
    run: (actor, input) => completeImageUpload(actor, input),
    targetId: uploadedKey,
  }),
  defineTool({
    name: 'import_image_from_url',
    title: 'Import an image from a URL',
    description:
      'For an image that already has a public URL. The server downloads a public https image (up to 200MB; jpg, png, webp, gif or avif) into storage and returns its URL. Private or internal addresses are refused. Save the URL in a record within 2 days; unused uploads are deleted.',
    scope: 'gyms:write',
    gate: [...gate],
    // 호출자가 고른 외부 주소에서 내려받는다.
    annotations: { openWorldHint: true },
    input: z.object({
      target,
      url: z
        .string()
        .max(MAX_URL_LENGTH)
        .url()
        .refine(
          (value) => value.startsWith('https://'),
          'Only https URLs are allowed.'
        ),
    }),
    run: (actor, input) => importImageFromUrl(actor, input),
    targetId: uploadedKey,
  }),
  defineTool({
    name: 'get_image_upload_link',
    title: 'Get a link where the user uploads images',
    description:
      'For clients that cannot run shell commands, such as the Claude and ChatGPT apps. A file attached to the chat cannot be sent to GYMS directly. Returns uploadUrl, a GYMS page where the signed-in user picks the files again (phone or computer). Give the user the link, wait until they say the upload is done, then call list_uploaded_images.',
    scope: 'gyms:write',
    gate: [...gate],
    annotations: { readOnlyHint: true },
    input: z.object({ target }),
    run: (actor, input) => getImageUploadLink(actor, input),
  }),
  defineTool({
    name: 'list_uploaded_images',
    title: 'List images the user uploaded on the website',
    description:
      'Returns the images the user uploaded on the GYMS website for this target, oldest first, with URLs for mainImage/contentImages/profileImage. At most the 100 newest; olderNotListed says there were more. "unfinished" counts files that did not arrive or are not images; the user may have sent them again. If nothing is listed, the user may not be done or may have signed in with another account. Save a URL in a record within 24 hours of the upload; unused uploads are deleted.',
    // 올릴 수 있는 사람만 쓴다. 읽기 전용 토큰은 서비스의 권한 확인(authorizeTarget)을 통과하지 못한다.
    scope: 'gyms:write',
    gate: [...gate],
    annotations: { readOnlyHint: true },
    input: z.object({
      target,
      since: z.iso
        .datetime({ offset: true })
        .optional()
        .describe(
          'since from get_image_upload_link. Omit for the last 24 hours.'
        ),
    }),
    run: (actor, input) => listUploadedImages(actor, input),
  }),
]
