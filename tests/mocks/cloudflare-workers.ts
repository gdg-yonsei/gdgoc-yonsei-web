// Node에는 workerd의 `cloudflare:workers`가 없다. DB가 필요한 테스트는 `vi.mock('@/db')`로 테스트 DB를 넘긴다.
export const env = {} as WorkerBindings
