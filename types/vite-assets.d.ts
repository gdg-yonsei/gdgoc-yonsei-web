/// <reference types="@vitejs/plugin-rsc/types" />
// Vite가 `?inline`으로 가져온 파일을 `data:` 주소 문자열로 바꾼다.
declare module '*?inline' {
  const dataUrl: string
  export default dataUrl
}
