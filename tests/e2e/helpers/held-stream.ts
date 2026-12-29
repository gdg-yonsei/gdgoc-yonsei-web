/**
 * 서버가 먼저 보낸 뼈대만 브라우저에 주고 나머지 HTML은 `release`까지 붙잡는 프록시. DB를 잠가 데이터를 늦추던 검사를
 * 대신한다. D1에는 밖에서 걸 수 있는 잠금이 없다. React가 뼈대 뒤에 보내는 내용은 `<div hidden id="S:`로 시작하므로,
 * 서버가 데이터를 기다린 뒤에야 HTML을 보내면 붙잡을 것이 없어 로딩 화면 검사가 실패한다.
 */
import { createServer, request } from 'node:http'
import type { AddressInfo } from 'node:net'
import { E2E_PORT } from '../setup/worker-env'

const LATE_CONTENT = '<div hidden id="S:'

export async function holdLateContent(): Promise<{
  origin: string
  release: () => void
  close: () => Promise<void>
}> {
  let release!: () => void
  const released = new Promise<void>((resolve) => (release = resolve))

  const server = createServer((incoming, outgoing) => {
    const upstream = request(
      {
        host: 'localhost',
        port: E2E_PORT,
        path: incoming.url,
        method: incoming.method,
        headers: {
          ...incoming.headers,
          // 이미지를 줄일 때 Worker가 이 주소에서 원본을 가져온다. 프록시의 주소를 주면 프록시가 닫힐 때 끊긴다.
          host: `localhost:${E2E_PORT.toString()}`,
          // 압축하면 뼈대가 끝나는 자리를 찾을 수 없다.
          'accept-encoding': 'identity',
        },
      },
      (response) => {
        outgoing.writeHead(response.statusCode!, response.headers)
        if (!response.headers['content-type']?.startsWith('text/html')) {
          response.pipe(outgoing)
          return
        }
        void (async () => {
          let pending = ''
          response.setEncoding('utf8')
          for await (const chunk of response as AsyncIterable<string>) {
            pending += chunk
            const late = pending.indexOf(LATE_CONTENT)
            if (late >= 0) {
              outgoing.write(pending.slice(0, late))
              pending = pending.slice(late)
              await released
            }
            // 표식이 두 조각에 나뉘어 올 수 있어 끝부분은 남겨 둔다.
            const safe = Math.max(0, pending.length - LATE_CONTENT.length)
            outgoing.write(pending.slice(0, safe))
            pending = pending.slice(safe)
          }
          outgoing.end(pending)
        })()
      }
    )
    incoming.pipe(upstream)
  })
  await new Promise<void>((resolve) => server.listen(0, 'localhost', resolve))

  return {
    origin: `http://localhost:${(server.address() as AddressInfo).port}`,
    release,
    close: async () => {
      release()
      server.closeAllConnections()
      await new Promise((resolve) => server.close(resolve))
    },
  }
}
