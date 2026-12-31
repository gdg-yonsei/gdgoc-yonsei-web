import type { ImageTarget } from '@/lib/server/services/admin/images/shared'
import type { Locale } from '@/lib/i18n'

type Messages = {
  title: Record<ImageTarget, string>
  intro: string
  account: (name: string) => string
  notice: string
  choose: string
  chooseMore: string
  retry: (count: number) => string
  skip: (count: number) => string
  uploading: (current: number, total: number) => string
  done: (count: number) => string
  failed: Record<'file' | 'limit' | 'refused', (count: number) => string>
  errorTitle: string
  invalidLink: string
  notAllowed: string
}

/** 이미지 업로드 화면 문구. 이 화면에서만 쓰므로 관리자 공용 사전과 따로 둔다. */
export const IMAGE_UPLOAD_MESSAGES: Record<Locale, Messages> = {
  en: {
    title: {
      sessions: 'Upload session photos',
      projects: 'Upload project images',
      users: 'Upload your profile image',
    },
    intro:
      'Your AI assistant asked for these images. Pick the files here, then go back to the conversation and say you are done.',
    account: (name) => `Signed in as ${name}`,
    notice:
      'JPG, PNG, WebP, GIF or AVIF, up to 200MB each. Location and camera details are removed. Uploaded images have a public address, and ones you do not use are deleted after 24 hours.',
    choose: 'Choose images',
    chooseMore: 'Upload more',
    retry: (count) =>
      `Try the failed ${count === 1 ? 'image' : 'images'} again`,
    skip: (count) => `Skip the failed ${count === 1 ? 'image' : 'images'}`,
    uploading: (current, total) =>
      `Uploading ${current} of ${total}. Keep this page open.`,
    done: (count) =>
      `${count === 1 ? '1 image' : `${count} images`} uploaded. Go back to the conversation and say you are done.`,
    failed: {
      file: (count) =>
        `${count === 1 ? '1 image was' : `${count} images were`} not uploaded. Check the file format and your connection, then try again.`,
      limit: (count) =>
        `${count === 1 ? '1 image was' : `${count} images were`} not uploaded because you reached the upload limit. Try again in an hour.`,
      refused: (count) =>
        `${count === 1 ? '1 image was' : `${count} images were`} not uploaded. Reload the page and sign in again.`,
    },
    errorTitle: 'Images cannot be uploaded here',
    invalidLink: 'The link is not valid. Ask your AI assistant for a new one.',
    notAllowed: 'This account cannot upload these images.',
  },
  ko: {
    title: {
      sessions: '세션 사진 올리기',
      projects: '프로젝트 이미지 올리기',
      users: '내 프로필 이미지 올리기',
    },
    intro:
      'AI 도구가 요청한 이미지입니다. 여기서 파일을 고른 뒤, 대화로 돌아가 다 올렸다고 알려 주세요.',
    account: (name) => `${name} 계정으로 올립니다`,
    notice:
      'JPG, PNG, WebP, GIF, AVIF 파일을 한 장에 200MB까지 올릴 수 있습니다. 촬영 위치와 카메라 정보는 지웁니다. 올린 이미지에는 공개 주소가 생기고, 쓰지 않은 이미지는 24시간 뒤에 지웁니다.',
    choose: '이미지 고르기',
    chooseMore: '더 올리기',
    retry: () => '실패한 이미지 다시 올리기',
    skip: () => '실패한 이미지 빼기',
    uploading: (current, total) =>
      `${total}장 중 ${current}번째를 올리는 중입니다. 이 화면을 닫지 마세요.`,
    done: (count) =>
      `이미지 ${count}장을 올렸습니다. 대화로 돌아가 다 올렸다고 알려 주세요.`,
    failed: {
      file: (count) =>
        `이미지 ${count}장을 올리지 못했습니다. 파일 형식과 인터넷 연결을 확인하고 다시 시도해 주세요.`,
      limit: (count) =>
        `올릴 수 있는 한도에 닿아 이미지 ${count}장을 올리지 못했습니다. 한 시간 뒤에 다시 시도해 주세요.`,
      refused: (count) =>
        `이미지 ${count}장을 올리지 못했습니다. 화면을 새로 고치고 다시 로그인해 주세요.`,
    },
    errorTitle: '이미지를 올릴 수 없습니다',
    invalidLink: '링크가 올바르지 않습니다. AI 도구에 새 링크를 요청해 주세요.',
    notAllowed: '이 계정으로는 이 이미지를 올릴 수 없습니다.',
  },
}
