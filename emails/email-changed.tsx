// 로그인 이메일 변경 안내 메일은 pnpm email:dev로 미리 볼 수 있다. 바뀌기 전 주소로 보낸다.
import {
  Tailwind,
  pixelBasedPreset,
  Html,
  Head,
  Body,
  Preview,
  Container,
  Heading,
  Img,
  Section,
} from 'react-email'

interface EmailChangedProps {
  /** 첫 글자만 남기고 가린 새 주소. */
  maskedNewEmail: string
}

const EmailChanged = ({ maskedNewEmail }: EmailChangedProps) => {
  return (
    <Html>
      <Head />
      <Tailwind
        config={{
          presets: [pixelBasedPreset],
        }}
      >
        <Body className="mx-auto my-auto bg-white px-2 font-sans">
          <Preview>[GDGoC Yonsei] 로그인 이메일이 바뀌었습니다</Preview>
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
              GYMS 계정의 로그인 이메일이 {maskedNewEmail}(으)로 바뀌었습니다.
              본인이 한 일이 아니면 바로 LEAD에게 알려 주세요.
            </p>
            <p className="text-[14px] leading-[24px] text-black">
              The sign-in email of your GYMS account was changed to{' '}
              {maskedNewEmail}. If you did not do this, tell a LEAD right away.
            </p>
          </Container>
        </Body>
      </Tailwind>
    </Html>
  )
}

EmailChanged.PreviewProps = {
  maskedNewEmail: 'n***@e***',
}

export default EmailChanged
