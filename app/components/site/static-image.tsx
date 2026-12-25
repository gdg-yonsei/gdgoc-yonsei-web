/** 상호작용이 없는 서버 컴포넌트용 이미지. next/image의 클라이언트 코드를 보내지 않으려고 `getImageProps`로 속성만 만든다. */
import { getImageProps, type ImageProps } from 'next/image'

export default function StaticImage(props: ImageProps) {
  // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text -- alt는 getImageProps가 넣는다
  return <img {...getImageProps(props).props} />
}
