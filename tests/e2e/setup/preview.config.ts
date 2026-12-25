import { cloudflare } from '@cloudflare/vite-plugin'
import { defineConfig } from 'vite'
import { localImages } from '../../../scripts/vite/local-images'
import { E2E_STATE_DIR } from './worker-env'

export default defineConfig({
  // 저장소의 .env에 있는 진짜 값을 읽지 않도록 빈 폴더를 가리킨다.
  envDir: E2E_STATE_DIR,
  plugins: [
    localImages(),
    cloudflare({
      // 원격 D1·R2에는 어떤 설정으로도 연결하지 않는다.
      remoteBindings: false,
      persistState: { path: E2E_STATE_DIR },
      // 디버거 포트는 샤드끼리 부딪친다.
      inspectorPort: false,
    }),
  ],
})
