import SiteImage from '@/app/components/site-image'
import { initials } from '@/lib/format/text'
import { allowedUserImage } from '@/lib/image-url'

/** 옆에 이름이 함께 나오는 자리에 쓰므로 대체 텍스트를 비우고, 사진이 없으면 머리글자를 표시한다. */
export default function MemberAvatar({
  image,
  name,
  preload = false,
}: {
  image: string | null
  name: string
  preload?: boolean
}) {
  const src = allowedUserImage(image)

  return (
    <span className="member-avatar">
      {src ? (
        <SiteImage
          src={src}
          alt=""
          width={112}
          height={112}
          sizes="56px"
          preload={preload}
        />
      ) : (
        <span aria-hidden="true">{initials(name)}</span>
      )}
    </span>
  )
}
