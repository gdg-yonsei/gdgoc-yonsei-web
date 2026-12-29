// 개발 서버가 쓰는 로컬 D1에 마이그레이션을 적용한다. 운영 DB는 배포 과정에서 `cf d1 migrations apply`로 적용한다.
import { openLocalD1 } from './lib/local-d1'

async function main() {
  const { dispose } = await openLocalD1()
  await dispose()
  console.log('Local D1 is up to date.')
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
