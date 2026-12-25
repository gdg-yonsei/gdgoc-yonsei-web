/**
 * Worker 진입점. 요청은 vinext에 그대로 넘기고, 하루 한 번 Cron Trigger가 부르는 정리를 더한다.
 * 다시 내보내는 이름은 Response Store의 Durable Object와 진입점이라 지우면 배포가 깨진다.
 */
import handler from 'vinext/server/fetch-handler'

export * from 'vinext/server/fetch-handler'
export { RateLimiter } from '@/lib/server/rate-limit/durable-object'

export default {
  ...handler,
  // 요청마다 필요하지 않은 코드라 부를 때 가져온다. 돌려준 Promise가 끝날 때까지 Worker가 살아 있다.
  async scheduled(controller: { scheduledTime: number }) {
    const { runDailyMaintenance } = await import('@/lib/server/maintenance')
    await runDailyMaintenance(new Date(controller.scheduledTime))
  },
}
