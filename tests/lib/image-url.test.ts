import { describe, expect, it } from 'vitest'
import {
  allowedUserImage,
  isSiteImageUrl,
  joinImageUrl,
  transformedImageUrl,
} from '@/lib/image-url'

describe('joinImageUrl', () => {
  it.each([
    ['https://cdn.example', 'sessions/a.png'],
    ['https://cdn.example/', 'sessions/a.png'],
    ['https://cdn.example//', '/sessions/a.png'],
    [' https://cdn.example/ ', 'sessions/a.png'],
  ])('joins %s and %s with one slash', (base, key) => {
    expect(joinImageUrl(base, key)).toBe('https://cdn.example/sessions/a.png')
  })
})

describe('transformedImageUrl', () => {
  const allowed = [
    'https://image.gdgyonsei.moveto.kr/projects/4ef0a326-52ec-4da5-b204-9a67c7332a0f.webp',
    'https://image.gdgyonsei.moveto.kr/sessions/a.png',
    'https://image.gdgyonsei.moveto.kr/users/user-id/4ef0a326.jpg',
    'https://dev.image.gdgyonsei.moveto.kr/users/a.avif',
    'https://avatars.githubusercontent.com/u/12345?v=4',
    'https://lh3.googleusercontent.com/a/ACg8ocKabc=s96-c',
    'https://lh3.googleusercontent.com/a-/ALV-UjXabc=s96-c',
  ]
  const rejected = [
    // 같은 원본에 쿼리만 바꿔 최적화 캐시를 계속 빗나가게 하는 요청
    'https://image.gdgyonsei.moveto.kr/projects/a.webp?n=1',
    'https://lh3.googleusercontent.com/a/ACg8ocKabc=s96-c?n=1',
    'https://avatars.githubusercontent.com/u/1',
    'https://avatars.githubusercontent.com/u/1?v=5',
    'https://avatars.githubusercontent.com/u/1?v=4&n=1',
    // 업로드 접두사 밖의 경로, Google 계정 사진이 아닌 lh3 콘텐츠
    'https://image.gdgyonsei.moveto.kr/cdn-cgi/image/width=9999/projects/a.webp',
    'https://image.gdgyonsei.moveto.kr/other/a.webp',
    'https://lh3.googleusercontent.com/pw/huge-photo=w16383',
    'https://lh3.googleusercontent.com/d/drive-file-id',
    'https://avatars.githubusercontent.com/in/1',
    'http://image.gdgyonsei.moveto.kr/projects/a.webp',
    'https://attacker.example/projects/a.webp',
  ]

  it.each(allowed)('lets Cloudflare transform %s', (url) => {
    expect(transformedImageUrl(url, 640)).toMatch(
      /^\/cdn-cgi\/image\/width=640,[^/]+\/https:/
    )
  })

  it.each(rejected)('keeps Cloudflare away from %s', (url) => {
    expect(transformedImageUrl(url, 640)).toBeNull()
  })

  it('sends only our own images back to the original when a transform fails', () => {
    expect(transformedImageUrl('/project-default.png', 640)).toBe(
      '/cdn-cgi/image/width=640,quality=75,format=auto,fit=scale-down,metadata=none,onerror=redirect/project-default.png'
    )
    expect(
      transformedImageUrl('https://lh3.googleusercontent.com/a/x=s96-c', 640)
    ).not.toContain('onerror')
  })
})

describe('isSiteImageUrl', () => {
  it.each([
    '/project-default.png',
    '/logos/yonsei-university.svg',
    'https://image.gdgyonsei.moveto.kr/projects/a.webp',
    'https://dev.image.gdgyonsei.moveto.kr/sessions/a.png',
  ])('accepts %s', (src) => {
    expect(isSiteImageUrl(src)).toBe(true)
  })

  it.each([
    'https://attacker.example/p.png',
    'https://avatars.githubusercontent.com/u/1',
    'https://lh3.googleusercontent.com/a/abc=s96-c',
    'https://image.gdgyonsei.moveto.kr/projects/a.webp?n=1',
    'https://image.gdgyonsei.moveto.kr.attacker.example/projects/a.webp',
    'https://image.gdgyonsei.moveto.kr:8443/projects/a.webp',
    'https://user@image.gdgyonsei.moveto.kr/other/a.webp',
    'http://image.gdgyonsei.moveto.kr/projects/a.webp',
    '//attacker.example/p.png',
    '/\\attacker.example/p.png',
    '/\t/attacker.example/p.png',
    '/a?b',
    'p.png',
    'data:image/png;base64,AAAA',
    'javascript:alert(1)',
    '',
  ])('rejects %j', (src) => {
    expect(isSiteImageUrl(src)).toBe(false)
  })
})

describe('allowedUserImage', () => {
  it.each([
    '/default-user-profile.png',
    'https://image.gdgyonsei.moveto.kr/users/a.webp',
    'https://avatars.githubusercontent.com/u/12345?v=4',
    'https://lh3.googleusercontent.com/a/ACg8ocKabc=s96-c',
  ])('keeps %s', (src) => {
    expect(allowedUserImage(src)).toBe(src)
  })

  // 저장된 GitHub 아바타 주소의 쿼리는 여러 가지다. 변환을 허용한 주소 하나로 맞춰야 그림이 나온다.
  it.each([
    'https://avatars.githubusercontent.com/u/12345',
    'https://avatars.githubusercontent.com/u/12345?v=3',
    'https://avatars.githubusercontent.com/u/12345?s=400&u=abc&v=4',
  ])('turns %s into the one address Cloudflare may transform', (src) => {
    const image = allowedUserImage(src)
    expect(image).toBe('https://avatars.githubusercontent.com/u/12345?v=4')
    expect(transformedImageUrl(image!, 640)).not.toBeNull()
  })

  it.each([
    // 그대로 내보내면 보는 사람의 브라우저가 그 호스트에 직접 요청한다.
    'https://attacker.example/t.svg',
    'https://attacker.example/photo.png',
    // 쿼리가 붙은 내부 경로는 운영 빌드의 next/image가 예외를 던진다.
    '/a?b',
    '//attacker.example/t.svg',
    'data:image/svg+xml;base64,AAAA',
    'https://lh3.googleusercontent.com/pw/any-upload',
    '',
    null,
    undefined,
  ])('drops %j', (src) => {
    expect(allowedUserImage(src)).toBeNull()
  })
})
