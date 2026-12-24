# 이미지 업로드

이미지는 Cloudflare R2(S3 호환)에 저장하고, DB에는 **공개 URL**을 저장한다.
공개 URL은 `NEXT_PUBLIC_IMAGE_URL` + 객체 키(`projects/{uuid}.png` 같은 모양)다.

| 모듈                                | 역할                                                                                                    |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `lib/server/storage/r2.ts`          | R2를 직접 다루는 **유일한** 모듈: presigned URL, 조회, 삭제, 스트리밍 업로드                            |
| `lib/server/storage/r2-client.ts`   | S3 클라이언트 싱글턴(테스트에서 가로채기 쉽게 분리)                                                     |
| `lib/server/storage/object-key.ts`  | 공개 URL ↔ 객체 키 변환, 경로 조작·확장자·리소스 접두사 검사                                            |
| `lib/image-url.ts`                  | 클라이언트에서도 쓰는 공개 URL 조립(슬래시 하나로 이어 붙임)                                            |
| `lib/upload-image.ts`               | 브라우저 쪽 업로드 흐름(메타데이터 제거 → presign 요청 → R2 PUT → 응답 검사)                            |
| `lib/image-metadata.ts`             | EXIF·XMP·IPTC 제거(브라우저와 서버가 함께 쓴다). 아래 "메타데이터 제거" 참고                            |
| `lib/server/image-upload-route.ts`  | 세션·프로젝트 presign API 라우트 팩토리                                                                 |
| `lib/server/services/admin/images/` | MCP 업로드 서비스(최대 200MB, URL 가져오기, 한도). `index.ts`가 진입점, `lifecycle.ts`가 기록 생애 주기 |
| `lib/server/uploads/*`              | MCP 업로드 보조: 매직 바이트 판별, SSRF 방어, 업로드 기록, 완료 토큰                                    |

## 1. 관리자 웹 업로드

```mermaid
sequenceDiagram
  participant B as 브라우저 (DataImageInput)
  participant API as /api/admin/{projects,sessions}/{main,content}-image
  participant R2 as Cloudflare R2
  participant SA as Server Action → 서비스

  B->>B: 파일에서 EXIF 같은 메타데이터 제거
  B->>API: POST { fileName, type, size }
  API->>API: 권한(역할) · 확장자→형식 · 크기 한도 · 시간당 한도 · 객체 키 `{리소스}/{uuid}.{ext}`
  API-->>B: { uploadUrl (15분), fileName, contentType }
  B->>R2: PUT 파일 (서명된 Content-Type 그대로)
  B->>B: 공개 URL을 숨은 필드에 넣고, 기존 저장 이미지는 유지
  B->>SA: 폼 제출
  SA->>SA: 새 이미지 값이 우리 업로드 URL(해당 접두사)인지 확인
  SA->>R2: 새 URL의 객체가 실제 이미지인지 확인(크기, 매직 바이트) 후 저장
  SA->>R2: DB 커밋 뒤, 다른 행이 쓰지 않는 교체된 이미지만 정리
```

- 파일은 서버를 거치지 않는다. 서버는 서명만 한다. 그래서 **서명이 유일한 통제 지점**이다.
  - 형식은 확장자로 서버가 정한다(jpg, jpeg, png, webp, gif, avif. SVG는 받지 않는다). 요청의 `type`이 그 형식과 다르면 거절한다.
  - `Content-Type`과 `Content-Length`를 서명에 넣는다. 서명하지 않으면 업로더가 `text/html`로 올려 이미지 도메인에서
    스크립트를 실행시키거나 한도를 넘는 파일을 올릴 수 있다. 서명하지 않는 발급 함수는 두지 않는다(`presignSizedImageUpload`만 있다).
  - 사용자당 시간당 300장까지 발급한다(`mcp_image_upload`에 키 없는 예약으로 센다). 넘으면 429.
- 이미지 삭제 API는 없다. 쓰지 않게 된 이미지는 아래 정리 절차로만 지운다.
- 업로드 중에는 전역 atom(`lib/admin/atoms.ts`)으로 제출 버튼을 막는다. 업로드가 끝나기 전에 제출하면 이미지가 빠진 채 저장되기 때문이다.
- 다중 이미지 입력은 미리보기·공개 URL을 고유 ID가 있는 한 항목으로 관리한다. 업로드 중 삭제한 항목은 완료 후 다시 추가하지 않고, 실패 시 해당 배치만 제거한다.
- 업로드에 실패하면 이전 값을 유지한다. `lib/upload-image.ts`가 응답 상태와 모양을 검사해, 오류 응답이 URL처럼 저장되는 일을 막는다.
- 프로필 이미지는 `/api/admin/members/profile-image`에서 presign을 받고, 올린 뒤 `/api/admin/members/{id}`로 URL을 저장한다(폼 제출과 별개로 즉시 반영).

### 쓰지 않게 된 이미지 정리

| 상황 | 동작                                                                                                                                                                                   |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 수정 | DB 트랜잭션이 커밋된 **뒤** 빠진 이미지를 지운다(`deleteRemovedImages`). R2는 트랜잭션에 묶을 수 없기 때문이다. 실패하면 로그만 남기고 수정은 성공으로 본다(쓰지 않는 객체가 남을 뿐). |
| 삭제 | DB 행을 **먼저** 지우고 `cleanupDeletedResource`가 공개 캐시와 이미지를 정리한다. 캐시 실패가 이미지 정리를 막지 않으며, R2 정리 실패는 로그로 남긴다(이미 커밋된 삭제는 성공).        |

키 정규화 단계에서 외부 URL(GitHub 아바타 등)과 기본 이미지는 걸러지므로 우리 버킷의 해당 접두사 객체만 지운다.

정리 전에 `findReferencedImageKeys`(`lib/server/storage/image-references.ts`)로 프로젝트·세션·프로필 행이 그 객체를
아직 쓰는지 확인하고, 쓰고 있으면 남긴다. 이미지 열뿐 아니라 Markdown 본문(프로젝트 `content`, 세션 `description`)에
넣은 이미지도 참조로 본다. 빠진 키가 여러 개여도 조회는 한 번이다. 이미지 URL은 공개돼 있어서, 참조 확인이 없으면 남의 이미지 URL을 자기 항목에
넣었다가 빼는 것만으로 그 이미지를 지울 수 있기 때문이다. 확인에 실패하면 아무것도 지우지 않는다.

### 저장할 수 있는 이미지 값

서비스(`findUnacceptableImages`)는 폼·MCP가 보낸 이미지 값을 다음 중 하나일 때만 저장한다.

- 그 행에 이미 있던 값(옛 형식, 소셜 아바타 포함): 그대로 유지할 수 있다.
- 해당 접두사(`projects/`, `sessions/`, `users/`)로 우리 업로드가 만든 공개 URL 그대로.
- 사이트 정적 이미지(`/project-default.png` 등 고정 목록).

외부 주소, 다른 종류의 객체, 쿼리가 붙은 URL은 거절한다.

프로젝트·세션 서비스는 **새로 들어온** 업로드 URL의 실제 객체도 확인한다(`verifyUploadedImages`,
`lib/server/services/admin/images/verify.ts`). 브라우저가 R2로 바로 올리는 웹 업로드는 발급 때 선언한 값만 볼 수 있어서,
저장 시점에 객체가 있고, 1바이트~200MB이며, 매직 바이트가 허용하는 이미지 형식이고(확장자와 달라도 된다), 내려받기용
`Content-Disposition`이나 `Content-Encoding`이 붙어 있지 않은지 본다. 맞지 않으면 `VALIDATION`, R2를 읽지 못하면
`INTERNAL`로 저장을 거절한다. 그 행에 이미 있던 값과 정적 이미지는 확인하지 않는다. 저장하지 않고 버킷에만 올려 둔
객체는 이 확인으로 막지 못한다.

## 2. MCP 업로드 (최대 200MB)

셸이 있는 클라이언트와 없는 클라이언트를 위해 두 경로가 있다.

### 2-1. 직접 업로드: `create_image_upload` → `complete_image_upload`

1. `create_image_upload`: 형식·크기를 받아 presigned PUT URL(15분)을 돌려준다. 서명에 `Content-Type`과 `Content-Length`가 들어가 다른 파일을 올릴 수 없다.
   함께 주는 `uploadToken`(HMAC, 1시간)은 객체 키·사용자·만료를 묶는다.
2. 클라이언트가 `curl`로 업로드한다.
3. `complete_image_upload`: 토큰을 검증하고, 실제 크기와 **매직 바이트**(`image-signature.ts`)로 형식을 확인한 뒤 공개 URL을 돌려준다. 맞지 않으면 객체를 지운다.
   JPEG·PNG·WebP·AVIF는 URL을 주기 전에 객체를 읽어 메타데이터를 뺀 내용으로 **같은 키에 다시 쓴다**(`stripStoredImageMetadata`).
   돌려주는 `sizeBytes`는 다시 쓴 뒤의 크기다. 다시 쓰기는 URL 가져오기와 같은 동시 전송 제한을 쓰며, 자리가 없으면
   `RATE_LIMITED`로 답하고 같은 토큰으로 다시 완료할 수 있다. 다시 쓰기에 실패하면 객체를 지우고 URL을 주지 않는다.

토큰이 있어야 완료할 수 있으므로, 이미 사이트에 있는 이미지 키나 다른 사람의 업로드를 넘겨 검증·삭제하게 만들 수 없다.

### 2-2. URL 가져오기: `import_image_from_url`

공개 https 이미지를 R2 멀티파트 업로드로 **스트리밍**한다(메모리에 다 올리지 않는다). 서버가 임의 URL에 접속하므로
SSRF 방어가 핵심이다(`lib/server/uploads/remote-fetch.ts`).

- DNS 결과 가운데 하나라도 사설·루프백·링크 로컬·IPv4 호환·IPv4 변환·6to4·Teredo·NAT64·discard·문서용 대역이면 연결하지 않는다.
- 리다이렉트마다, 그리고 실제 연결 시점에 다시 확인한다(DNS rebinding 방지).
- 이름은 `dns.lookup`(libuv 스레드 풀) 대신 c-ares `Resolver`로 조회한다(2초, 2회). 느린 네임서버가 서버 전체의 이름 해석을 막지 못한다.
- 홉마다 DNS 조회부터 응답 헤더까지 30초, 전체 전송 10분 제한.
- 동시에 받는 수는 사용자당 2개, 서버 전체 4개다(`lib/server/uploads/transfer-slots.ts`, 메모리). 자리가 없으면 기다리지 않고
  `RATE_LIMITED`로 답하며 시간당 한도는 쓰지 않는다. 전송 하나는 10MB 파트 2개(약 20MB)까지만 메모리에 둔다.
- `accept-encoding: identity`로 요청하고, 응답에 `Content-Encoding`이 있으면 본문을 읽지 않고 거부한다(압축 폭탄 방지).
  거부하는 응답은 모두 본문을 닫는다.
- 응답을 받기 전의 실패(이름 없음, 차단 주소, 연결 실패, 오류 상태, 리다이렉트 문제)는 호출자에게 같은 코드와 문구로 답한다.
  사유는 서버 로그(`mcp.images.import.fetch`)에만 남기고, URL은 쿼리를 뺀 origin과 경로만 기록한다.
- 받은 스트림에서 메타데이터를 빼고 저장한다(`streamImageToR2`). 200MB 한도는 받은 바이트로 센다.

### 2-3. 공통 규칙

- 허용 형식: jpg, jpeg, png, webp, gif, avif. **SVG는 거부**(스크립트를 담을 수 있다).
- 생성·수정 도구의 이미지 필드에는 이 도구들이 돌려준 URL만, 그리고 맞는 접두사(`sessions/`, `projects/`, `users/`)만 받는다.
- 한도: 사용자당 시간당 100회(직접 + 가져오기, 실패·거절 포함). 사용자별 advisory lock으로 세고 넣는 일을 한 트랜잭션에서 해 동시 요청이 한도를 넘지 못한다. 넘으면 `RATE_LIMITED`.
- 기록: `mcp_image_upload` 테이블. 새 업로드 요청은 완료되지 않고 만료된 기록을 최대 20개 임대(lease)해 R2 객체를 지운 뒤 정리한다. 정리가 가져간 업로드는 더 이상 완료할 수 없다.

## 3. 메타데이터 제거

휴대폰 사진의 EXIF에는 촬영 위치(GPS)·시각·기기 정보가 있고, 올린 원본은 공개 이미지 도메인에서 누구나 내려받을 수 있다.
그래서 세 경로 모두 공개 전에 `stripImageMetadata`(`lib/image-metadata.ts`)를 거친다.

| 경로             | 처리 위치                                                                        |
| ---------------- | -------------------------------------------------------------------------------- |
| 관리자 웹 업로드 | 브라우저(`lib/upload-image.ts`). presign 요청 전에 처리해 줄어든 크기를 선언한다 |
| MCP 직접 업로드  | 서버. `complete_image_upload`가 객체를 같은 키에 다시 쓴다                       |
| MCP URL 가져오기 | 서버. R2로 스트리밍하면서 뺀다                                                   |

픽셀을 다시 인코딩하지 않고 파일 구조에서 메타데이터만 빼거나 덮어쓴다. 화질, 색 프로파일(ICC), 애니메이션 프레임은
그대로이고, 스트림으로 처리해 파일 전체를 메모리에 올리지 않는다.

| 형식 | 처리                                                                                                        |
| ---- | ----------------------------------------------------------------------------------------------------------- |
| JPEG | APP1(EXIF, XMP), APP13(IPTC), 주석 조각을 뺀다. EXIF는 **방향 값 하나만** 남긴다                            |
| PNG  | `tEXt`·`zTXt`·`iTXt`·`tIME`·`eXIf` 청크와 `IEND` 뒤에 덧붙은 데이터를 뺀다. 방향은 남긴다                   |
| WebP | 앞쪽에 전체 길이가 적혀 있어 `EXIF`·`XMP` 청크 내용을 같은 길이로 덮어쓴다. 방향은 남긴다                   |
| AVIF | 항목 위치가 파일 오프셋이라 EXIF·XMP 항목 내용을 같은 길이로 덮어쓴다. 방향은 `irot`·`imir`에 있어 그대로다 |
| GIF  | 그대로 둔다(EXIF가 없다)                                                                                    |

한계:

- 웹 업로드는 브라우저에서 처리하므로, 화면을 거치지 않고 발급 API와 R2를 직접 호출하면 원본이 그대로 올라간다.
  자기 사진의 정보를 지키려는 처리이지 업로더를 막는 통제가 아니다.
- JPEG의 끝(EOI) 뒤에 붙은 데이터(모션 포토의 동영상, HDR 게인 맵의 보조 이미지)는 그대로 남는다. XMP를 빼므로
  Ultra HDR 사진은 일반(SDR) 이미지로 보인다.
- 이 처리를 넣기 전에 올라간 객체는 바뀌지 않는다.

## 4. 환경 변수

| 변수                             | 용도                                                   |
| -------------------------------- | ------------------------------------------------------ |
| `R2_ACCESS_KEY`, `R2_SECRET_KEY` | R2 API 토큰                                            |
| `CLOUDFLARE_ACCOUNT_ID`          | R2 엔드포인트(`https://{id}.r2.cloudflarestorage.com`) |
| `R2_BUCKET_NAME`                 | 버킷                                                   |
| `NEXT_PUBLIC_IMAGE_URL`          | 버킷 공개 도메인(공개 URL 조립)                        |
| `BETTER_AUTH_SECRET`             | MCP 업로드 토큰 서명 키                                |

`next/image`가 최적화할 수 있는 외부 이미지는 [`lib/image-url.ts`](../../lib/image-url.ts)의 `REMOTE_IMAGE_SOURCES`에
**직접 적혀 있고** `next.config.ts`의 `images.remotePatterns`가 그대로 쓴다. 호스트뿐 아니라 경로까지 좁힌다.

| 호스트                                                       | 경로                                  | 쿼리 |
| ------------------------------------------------------------ | ------------------------------------- | ---- |
| `image.gdgyonsei.moveto.kr`, `dev.image.gdgyonsei.moveto.kr` | `/projects/`, `/sessions/`, `/users/` | 없음 |
| `lh3.googleusercontent.com` (Google 프로필 사진)             | `/a/`, `/a-/`                         | 없음 |
| `avatars.githubusercontent.com` (GitHub 아바타)              | `/u/`                                 | 허용 |

이미지 도메인이나 객체 키 접두사를 바꾸면 환경 변수와 함께 이 목록도 고쳐야 한다. 목록 밖의 주소는 `/_next/image`가
400으로 거절한다. 최적화가 디코딩하는 원본은 6400만 화소까지다(`experimental.imgOptMaxInputPixels`).

R2 버킷에는 브라우저 PUT을 허용하는 CORS 설정이 필요하다(사이트 origin, `PUT`, `Content-Type` 헤더).

이미지 도메인은 사이트와 다른 출처지만 같은 상위 도메인을 쓸 수 있다. 스크립트가 실행되는 형식(HTML, SVG)이
올라가지 않도록 위 서명 규칙을 유지해야 한다.
