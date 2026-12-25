/**
 * 로컬에는 Cloudflare의 이미지 변환(/cdn-cgi/image)이 없다. 개발 서버와 e2e에서는 원본을 그대로 보여 준다: 사이트
 * 이미지는 원래 경로로 바꾸고 외부 이미지는 그 주소로 보낸다. 배포한 Worker에는 들어가지 않는다.
 */
import type { Connect, Plugin } from 'vite'

const originalImage: Connect.NextHandleFunction = (request, response, next) => {
  const source = /^\/cdn-cgi\/image\/[^/]+\/(.+)$/.exec(request.url ?? '')?.[1]
  if (source?.startsWith('https://')) {
    response.writeHead(302, { location: source }).end()
    return
  }
  if (source) request.url = `/${source}`
  next()
}

export function localImages(): Plugin {
  return {
    name: 'local-images',
    configureServer: ({ middlewares }) => void middlewares.use(originalImage),
    configurePreviewServer: ({ middlewares }) =>
      void middlewares.use(originalImage),
  }
}
