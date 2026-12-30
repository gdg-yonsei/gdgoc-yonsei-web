import {
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3'
import sharp from 'sharp'
import { E2E_WORKER_ENV, localR2Endpoint } from '../setup/worker-env'

/** `origin`에서 도는 Worker의 이미지 버킷. 앱과 같은 S3 요청으로 읽고 쓴다. 이름을 주면 다른 로컬 버킷을 연다. */
export function imagesAt(
  origin: string,
  Bucket = E2E_WORKER_ENV.R2_BUCKET_NAME
) {
  const client = new S3Client({
    region: 'auto',
    endpoint: localR2Endpoint(origin),
    forcePathStyle: true,
    credentials: {
      accessKeyId: E2E_WORKER_ENV.R2_ACCESS_KEY,
      secretAccessKey: E2E_WORKER_ENV.R2_SECRET_KEY,
    },
  })
  return {
    put: (Key: string, Body: Buffer) =>
      client.send(
        new PutObjectCommand({ Bucket, Key, Body, ContentType: 'image/jpeg' })
      ),
    get: async (Key: string) => {
      const { Body } = await client.send(new GetObjectCommand({ Bucket, Key }))
      return Buffer.from(await Body!.transformToByteArray())
    },
    keys: async () =>
      (
        (await client.send(new ListObjectsV2Command({ Bucket }))).Contents ?? []
      ).map(({ Key }) => Key),
  }
}

/** 촬영 기기가 적힌 사진. */
export const photo = () =>
  sharp({
    create: { width: 40, height: 30, channels: 3, background: '#4285f4' },
  })
    .withExif({ IFD0: { Make: 'SecretCamera' } })
    .jpeg()
    .toBuffer()
