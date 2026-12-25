// 이메일 변경 확인 메일은 pnpm email:dev로 미리 볼 수 있다.
// 요청자가 고른 주소로 나가므로 요청자가 정할 수 있는 글(이름 등)은 싣지 않는다.
import {
  Tailwind,
  pixelBasedPreset,
  Html,
  Head,
  Body,
  Button,
  Preview,
  Container,
  Heading,
  Hr,
  Img,
  Section,
} from 'react-email'

interface EmailChangeProps {
  confirmUrl: string
}

const EmailChange = ({ confirmUrl }: EmailChangeProps) => {
  return (
    <Html>
      <Head />
      <Tailwind
        config={{
          presets: [pixelBasedPreset],
        }}
      >
        <Body className="mx-auto my-auto bg-white px-2 font-sans">
          <Preview>[GDGoC Yonsei] 이메일 주소 변경 확인</Preview>
          <Container className="mx-auto my-[40px] max-w-[465px] rounded border border-solid border-[#eaeaea] p-[20px]">
            <Section className="mt-[32px]">
              <Img
                src={'https://gdgoc.yonsei.ac.kr/gdgoc-logo.png'}
                className={'mx-auto size-24'}
              ></Img>
            </Section>
            <Heading className="mx-0 my-[30px] p-0 text-center text-[24px] font-normal text-black">
              GDGoC Yonsei
            </Heading>
            <p className="text-[14px] leading-[24px] text-black">
              GYMS 계정의 로그인 이메일을 이 주소로 바꾸려는 요청이 있었습니다.
              직접 요청했다면 아래 버튼을 눌러 GYMS에 로그인한 뒤 변경을 확인해
              주세요. 링크는 1시간 동안 쓸 수 있습니다.
            </p>
            <p className="text-[14px] leading-[24px] text-black">
              Someone asked to use this address as the sign-in email of a GYMS
              account. If that was you, open the link below, sign in to GYMS and
              confirm the change. The link works for one hour.
            </p>
            <Section className="mt-[32px] mb-[32px] text-center">
              <Button
                className="rounded bg-[#000000] px-5 py-3 text-center text-[12px] font-semibold text-white no-underline"
                href={confirmUrl}
              >
                변경 확인하기 · Confirm the change
              </Button>
            </Section>
            <Hr className="mx-0 my-[26px] w-full border border-solid border-[#eaeaea]" />
            <p className="text-[12px] leading-[24px] text-[#666666]">
              요청한 적이 없다면 이 메일을 무시해 주세요. 확인하지 않으면
              아무것도 바뀌지 않습니다. If you did not ask for this, ignore this
              email. Nothing changes unless the change is confirmed.
            </p>
          </Container>
        </Body>
      </Tailwind>
    </Html>
  )
}

EmailChange.PreviewProps = {
  confirmUrl:
    'https://gdgoc.yonsei.ac.kr/auth/email-change?token=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
}

export default EmailChange
