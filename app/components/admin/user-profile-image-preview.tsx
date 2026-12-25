import SiteImage from '@/app/components/site-image'

export default function UserProfileImagePreview({
  src,
  alt,
  width,
  height,
  className,
}: {
  src: string | null
  alt: string
  width: number
  height: number
  className: string
}) {
  return (
    <SiteImage
      src={src ? src : '/default-user-profile.png'}
      alt={alt}
      width={width}
      height={height}
      className={`${className} object-cover`}
    />
  )
}
