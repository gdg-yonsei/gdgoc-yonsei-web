/** 없는 기수·상세 경로는 요청 종류와 무관하게 proxy가 먼저 404를 반환한다. 이 경계는 proxy 확인과 페이지의 캐시된 목록이 어긋난 동안에만 보인다.
 * 어떤 라우트와도 맞지 않는 URL은 `global-not-found.tsx`가 맡는다. */
import NotFoundView from '@/app/components/site/not-found-view'

export default function LocaleNotFound() {
  return (
    <div className="bg-stage text-on-stage">
      <NotFoundView />
    </div>
  )
}
