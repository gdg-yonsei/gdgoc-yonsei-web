import EnvelopeIcon from '@heroicons/react/24/outline/EnvelopeIcon'
import type { Locale } from '@/lib/i18n'
import {
  GithubIcon,
  InstagramIcon,
  LinkedInIcon,
} from '@/app/components/site/social-icons'
import MemberAvatar from '@/app/components/site/member-avatar'
import type { MemberArchiveCopy } from '@/lib/contents/archive-copy'
import {
  memberLinks,
  memberName,
  type MemberLinkKind,
  type MemberProfile,
} from '@/lib/site/members'

function LinkIcon({ kind }: { kind: MemberLinkKind }) {
  switch (kind) {
    case 'email':
      return <EnvelopeIcon aria-hidden="true" className="size-4" />
    case 'linkedin':
      return <LinkedInIcon className="size-4" />
    case 'instagram':
      return <InstagramIcon className="size-4" />
    case 'github':
      return <GithubIcon className="size-4" />
  }
}

/** `preload`는 첫 화면 카드의 이미지를 우선 로드한다. */
export default function MemberCard({
  user,
  lang,
  copy,
  preload = false,
}: {
  user: MemberProfile
  lang: Locale
  copy: MemberArchiveCopy
  preload?: boolean
}) {
  const name = memberName(user, lang)
  const links = memberLinks(user)

  return (
    <li className="member-card">
      <MemberAvatar image={user.image} name={name} preload={preload} />
      <div className="member-main">
        <p className="member-name">{name}</p>
        {links.length > 0 && (
          <ul className="member-links">
            {links.map(({ kind, href }) => (
              <li key={kind}>
                <a
                  href={href}
                  aria-label={`${copy[kind]} · ${name}`}
                  className="member-link"
                  {...(kind === 'email'
                    ? {}
                    : { target: '_blank', rel: 'noreferrer noopener' })}
                >
                  <LinkIcon kind={kind} />
                </a>
              </li>
            ))}
          </ul>
        )}
      </div>
    </li>
  )
}
