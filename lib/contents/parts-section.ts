/** 파트별 소개. `title`로 세션 기록의 파트 이름을 찾고, 약칭이면 `fullName`을 함께 보여 준다. */
export const partsSectionContent: ReadonlyArray<{
  title: string
  fullName?: string
  content: { en: string; ko: string }
}> = [
  {
    title: 'Front-End',
    content: {
      en: 'Builds the web pages people see and use. Members learn current web technologies and design pages that are fast and easy to use.',
      ko: '사용자가 보고 누르는 웹 화면을 만들어요. 다양한 웹 기술을 익히고, 빠르고 쓰기 편한 페이지를 설계해요.',
    },
  },
  {
    title: 'Back-End',
    content: {
      en: 'Builds the servers and infrastructure behind a service. In part sessions, members present and discuss topics from server domain design (DDD, MSA, JPA) to infrastructure.',
      ko: '서비스 뒤에서 돌아가는 서버와 인프라를 만들어요. 파트 세션에서는 서버 도메인 설계(DDD, MSA, JPA)부터 인프라까지 관심 있는 주제를 발표하고 토론해요.',
    },
  },
  {
    title: 'ML/AI',
    content: {
      en: 'Studies machine learning and AI models and puts them to use. In weekly part sessions, members present AI topics they care about and discuss them.',
      ko: '머신러닝과 AI 모델을 이해하고 직접 적용해요. 매주 파트 세션에서 관심 있는 AI 주제를 발표하고 자유롭게 토론해요.',
    },
  },
  {
    title: 'Cloud',
    content: {
      en: 'Deploys and runs services in the cloud. Members learn cloud technologies and apply them to real projects.',
      ko: '만든 서비스를 클라우드에 배포하고 운영해요. 배운 클라우드 기술을 실제 프로젝트에 적용해요.',
    },
  },
  {
    title: 'UI/UX',
    content: {
      en: 'Designs service structures and screens that are easy to use. Members research better user experiences with the Front-End part and apply them to real projects.',
      ko: '쓰기 편한 서비스 구조와 화면을 설계해요. 프론트엔드 파트와 함께 더 나은 사용자 경험을 연구하고 실제 프로젝트에 적용해요.',
    },
  },
  {
    title: 'DevRel',
    fullName: 'Developer Relations',
    content: {
      en: 'Connects people inside and outside the community. Members plan events, publish weekly insights on industry and chapter news, and support joint events with other communities.',
      ko: '커뮤니티 안팎을 연결해요. 행사를 기획하고, 업계와 내부 소식을 담은 주간 인사이트를 발행하고, 다른 커뮤니티와의 공동 행사를 도와요.',
    },
  },
]
