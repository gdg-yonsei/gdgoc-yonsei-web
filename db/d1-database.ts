/**
 * 운영 D1. Worker 설정(cloudflare.config.ts)과 로컬 도구(scripts/lib/local-d1.ts)가 함께 읽는다. 로컬 D1의 파일 이름도 이
 * ID로 정해지므로, 두 곳의 값이 다르면 시드한 DB와 개발 서버가 여는 DB가 달라진다.
 */
export const D1_DATABASE = {
  name: 'gdgoc-yonsei-db',
  id: 'a21fb5b9-8fef-44dd-a120-e1651c6ada52',
}
