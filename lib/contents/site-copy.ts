// 이 사전은 클라이언트 번들에 넣지 않는다. 클라이언트에는 필요한 문구만 prop으로 넘긴다.
import type { Locale } from '@/lib/i18n'

// 개별 설명이 없는 페이지는 기본값을 쓴다. homeDescription은 홈 메타데이터·구조화 데이터가 공유한다.
export const siteMetadataCopy: Record<
  Locale,
  { defaultTitle: string; defaultDescription: string; homeDescription: string }
> = {
  en: {
    defaultTitle: 'GDGoC Yonsei | Yonsei University Developer Community',
    defaultDescription:
      "Official website of GDGoC Yonsei, Yonsei University's student developer community. Explore technical sessions, projects, members, events, and activities.",
    homeDescription:
      "Official website of GDGoC Yonsei, Yonsei University's student developer community. Explore technical sessions, collaborative projects, members, events, and activities.",
  },
  ko: {
    defaultTitle: 'GDGoC Yonsei | 연세대학교 학생 개발자 커뮤니티',
    defaultDescription:
      '연세대학교 학생 개발자 커뮤니티 GDGoC Yonsei의 공식 웹사이트입니다. 기술 세션, 프로젝트, 구성원, 행사와 커뮤니티 활동을 확인하세요.',
    homeDescription:
      '연세대학교 학생 개발자 커뮤니티 GDGoC Yonsei의 공식 웹사이트입니다. 기술 세션, 협업 프로젝트, 구성원, 행사와 커뮤니티 활동을 확인하세요.',
  },
}

export type ChromeCopy = {
  skipToContent: string
  home: string
  primaryNav: string
  mobileNav: string
  menu: string
  openMenu: string
  closeMenu: string
  loadingMenu: string
  language: string
  sessions: string
  projects: string
  calendar: string
  members: string
  join: string
  footerBlurb: string
  footerExplore: string
  footerConnect: string
  footerSite: string
  chapterPage: string
  privacy: string
  terms: string
  source: string
  gyms: string
  clockLabel: string
}

export const chromeCopy: Record<Locale, ChromeCopy> = {
  en: {
    skipToContent: 'Skip to content',
    home: 'GDGoC Yonsei home',
    primaryNav: 'Primary navigation',
    mobileNav: 'Mobile primary navigation',
    menu: 'Menu',
    openMenu: 'Open navigation menu',
    closeMenu: 'Close navigation menu',
    loadingMenu: 'Loading navigation',
    language: 'Language',
    sessions: 'Sessions',
    projects: 'Projects',
    calendar: 'Calendar',
    members: 'Members',
    join: 'Join',
    footerBlurb:
      "GDGoC Yonsei is Yonsei University's student developer community in Sinchon, Seoul.",
    footerExplore: 'Explore',
    footerConnect: 'Connect',
    footerSite: 'Site',
    chapterPage: 'Official GDG chapter',
    privacy: 'Privacy Policy',
    terms: 'Terms of Service',
    source: 'Source code',
    gyms: 'GYMS for members',
    clockLabel: 'Sinchon, Seoul',
  },
  ko: {
    skipToContent: '본문 바로가기',
    home: 'GDGoC Yonsei 홈',
    primaryNav: '주 메뉴',
    mobileNav: '모바일 주 메뉴',
    menu: '메뉴',
    openMenu: '탐색 메뉴 열기',
    closeMenu: '탐색 메뉴 닫기',
    loadingMenu: '탐색 메뉴 로딩 중',
    language: '언어',
    sessions: '세션',
    projects: '프로젝트',
    calendar: '캘린더',
    members: '구성원',
    join: '함께하기',
    footerBlurb:
      'GDGoC Yonsei는 연세대학교 신촌캠퍼스의 학생 개발자 커뮤니티예요.',
    footerExplore: '둘러보기',
    footerConnect: '연결',
    footerSite: '사이트',
    chapterPage: '공식 GDG 챕터 페이지',
    privacy: '개인정보처리방침',
    terms: '이용약관',
    source: '소스 코드',
    gyms: '멤버 전용 GYMS',
    clockLabel: '서울 신촌',
  },
}

type HeroCopy = {
  eyebrow: string
  tagline: string
  primaryCta: string
  secondaryCta: string
  metaLabel: string
  schedule: string
  sessionsOne: string
  sessionsMany: string
  projectsOne: string
  projectsMany: string
  cohorts: string
  scrollCue: string
}

export const heroCopy: Record<Locale, HeroCopy> = {
  en: {
    eyebrow: 'Google Developer Groups on Campus · Yonsei University',
    tagline:
      "Yonsei University's student developer community. We connect, learn, and grow, then ship what we build.",
    primaryCta: 'How to join',
    secondaryCta: 'See projects',
    metaLabel: 'At a glance',
    schedule: 'Members-only tech talks · Tuesdays 19:00 KST',
    sessionsOne: '{count} session',
    sessionsMany: '{count} sessions',
    projectsOne: '{count} project',
    projectsMany: '{count} projects',
    cohorts: '{count} cohorts',
    scrollCue: 'Scroll',
  },
  ko: {
    eyebrow: 'Google Developer Groups on Campus · 연세대학교',
    tagline:
      '연세대학교 학생 개발자 커뮤니티. 함께 연결하고, 배우고, 성장하며 만든 것을 세상에 내놓아요.',
    primaryCta: '함께하기',
    secondaryCta: '프로젝트 보기',
    metaLabel: '한눈에 보기',
    schedule: '매주 기술 발표 · 화 19:00 · 멤버 전용',
    sessionsOne: '세션 {count}개',
    sessionsMany: '세션 {count}개',
    projectsOne: '프로젝트 {count}개',
    projectsMany: '프로젝트 {count}개',
    cohorts: '{count}개 기수',
    scrollCue: '아래로 스크롤',
  },
}

export type ProgramKey =
  | 'T19'
  | 'Part Session'
  | 'oTP'
  | 'Solution Challenge'
  | 'Yonsei X Korea Demo Day'
  | 'The Bridge Hackathon'

export type LandingCopy = {
  manifesto: {
    tag: string
    title: string
    statement: string
    asideTitle: string
    asideLink: string
    facts: { lead: string; body: string }[]
  }
  programs: {
    tag: string
    title: string
    intro: string
    titles: Record<ProgramKey, string>
    kickers: Record<ProgramKey, string>
    links: Record<ProgramKey, string>
  }
  funnel: { caption: string; steps: { value: string; label: string }[] }
  programArt: { yonsei: string; korea: string; flags: string }
  parts: { tag: string; title: string; intro: string; partLink: string }
  log: {
    tag: string
    title: string
    link: string
    loading: string
    next: string
    nextEmpty: string
    past: string
    emptyBody: string
  }
  releases: {
    tag: string
    title: string
    link: string
    loading: string
    emptyBody: string
  }
  people: {
    tag: string
    title: string
    countOne: string
    countMany: string
    loading: string
    link: string
  }
  join: {
    tag: string
    title: string
    lead: string
    facts: { term: string; description: string }[]
    instagram: string
    linkedin: string
    calendar: string
    partner: string
  }
}

// 홈 사실 정보는 다른 lib/contents 파일과 같아야 하며 챕터가 발표하지 않은 날짜는 약속하지 않는다.
export const landingCopy: Record<Locale, LandingCopy> = {
  en: {
    manifesto: {
      tag: '<about />',
      title: 'What is GDGoC Yonsei?',
      statement:
        'A student developer community at Yonsei University. We connect, learn and grow together, and turn what we learn into work our community can use.',
      asideTitle: 'What is GDG on Campus?',
      asideLink: 'The official GDG chapter',
      facts: [
        {
          lead: 'Every Tuesday at 19:00',
          body: 'Members meet for T19, where three people present a technology or an experience.',
        },
        {
          lead: 'Six parts',
          body: 'Every member belongs to a part that studies and runs workshops together.',
        },
        {
          lead: 'Solution Challenge 2023',
          body: 'Three Yonsei teams reached the Top 100, and HearSitter was a Top 10 finalist.',
        },
      ],
    },
    programs: {
      tag: '<programs />',
      title: 'Programs',
      intro: 'Weekly sessions, and the projects and events they lead to.',
      titles: {
        T19: 'T19',
        'Part Session': 'Part Sessions',
        oTP: 'oTP & Demo Day',
        'Solution Challenge': 'Solution Challenge',
        'Yonsei X Korea Demo Day': 'Yonsei × Korea Demo Day',
        'The Bridge Hackathon': 'The Bridge Hackathon',
      },
      kickers: {
        T19: 'Every Tuesday, 19:00 KST · Members only',
        'Part Session': 'Six parts · studies and workshops',
        oTP: 'Open Tech Project',
        'Solution Challenge': 'Google for Developers',
        'Yonsei X Korea Demo Day': 'With GDGoC Korea University',
        'The Bridge Hackathon': 'Yonsei · Korea · UTokyo · Waseda',
      },
      links: {
        T19: 'See T19 sessions',
        'Part Session': 'See part sessions',
        oTP: 'See projects',
        'Solution Challenge': 'See the 2023 results',
        'Yonsei X Korea Demo Day': 'See Demo Day records',
        'The Bridge Hackathon': 'See hackathon records',
      },
    },
    funnel: {
      caption: 'Solution Challenge 2023',
      steps: [
        { value: '3', label: 'in the Top 100' },
        { value: '1', label: 'Top 10 finalist' },
      ],
    },
    programArt: {
      yonsei: 'Yonsei University emblem',
      korea: 'Korea University emblem',
      flags: 'The flags of Korea and Japan, crossed on their poles',
    },
    parts: {
      tag: '<parts />',
      title: 'Six parts',
      intro:
        'Every member joins a part: a small team that studies, runs workshops and builds together.',
      partLink: '{part} sessions',
    },
    log: {
      tag: '<log />',
      title: 'Latest sessions',
      link: 'See all sessions',
      loading: 'Loading latest sessions',
      next: 'Next session',
      nextEmpty:
        'No session is scheduled yet. New dates appear on the calendar.',
      past: 'Past sessions',
      emptyBody: 'Sessions appear here once they are published.',
    },
    releases: {
      tag: '<releases />',
      title: 'Latest projects',
      link: 'See all projects',
      loading: 'Loading latest projects',
      emptyBody: 'Projects appear here once they are published.',
    },
    people: {
      tag: '<members />',
      title: 'The people',
      countOne: '{count} member in the {generation} cohort',
      countMany: '{count} members in the {generation} cohort',
      loading: 'Loading members',
      link: 'Meet the members',
    },
    join: {
      tag: '<join />',
      title: 'Build with us',
      lead: 'Join one of six parts, and learn and build with us.',
      facts: [
        { term: 'Who', description: 'Yonsei University students' },
        {
          term: 'Experience',
          description: 'We mainly select students who already have experience',
        },
        {
          term: 'Selection',
          description: 'Document screening, then an interview',
        },
        {
          term: 'When',
          description:
            'Every year during the summer vacation. Dates are announced on Instagram first',
        },
        {
          term: 'Activities',
          description:
            'T19 every Tuesday at 19:00 (2 hours, required) and part activities (2 hours a week)',
        },
        {
          term: 'Time',
          description:
            'At least 4 hours a week, plus your own time to prepare for each activity. We recommend 8 hours or more',
        },
      ],
      instagram: 'Follow on Instagram',
      linkedin: 'LinkedIn',
      calendar: 'See the calendar',
      partner:
        'Want to give a talk, sponsor us or run an event together? Email us.',
    },
  },
  ko: {
    manifesto: {
      tag: '<about />',
      title: 'GDGoC Yonsei는 어떤 커뮤니티인가요?',
      statement:
        '연세대학교의 학생 개발자 커뮤니티. 함께 연결하고 배우고 성장하며, 배운 것을 우리 공동체가 쓸 수 있는 결과물로 만들어요.',
      asideTitle: 'GDG on Campus란 무엇인가요?',
      asideLink: '공식 GDG 챕터 페이지',
      facts: [
        {
          lead: '매주 화요일 19:00',
          body: '멤버들이 모이는 T19에서 세 명이 기술이나 경험을 발표해요.',
        },
        {
          lead: '여섯 파트',
          body: '모든 멤버가 한 파트에 속해 함께 공부하고 워크숍을 열어요.',
        },
        {
          lead: 'Solution Challenge 2023',
          body: '연세대학교 세 팀이 Top 100에 들었고, 그중 HearSitter는 Top 10 파이널리스트예요.',
        },
      ],
    },
    programs: {
      tag: '<programs />',
      title: '프로그램',
      intro: '매주 열리는 세션과, 거기서 이어지는 프로젝트와 행사예요.',
      titles: {
        T19: 'T19',
        'Part Session': '파트 세션',
        oTP: 'oTP & 데모데이',
        'Solution Challenge': 'Solution Challenge',
        'Yonsei X Korea Demo Day': 'Yonsei × Korea Demo Day',
        'The Bridge Hackathon': 'The Bridge Hackathon',
      },
      kickers: {
        T19: '매주 화요일 19:00 · 멤버 전용',
        'Part Session': '여섯 파트 · 스터디와 워크숍',
        oTP: 'Open Tech Project',
        'Solution Challenge': 'Google for Developers',
        'Yonsei X Korea Demo Day': '고려대학교 GDGoC와 함께',
        'The Bridge Hackathon': 'Yonsei · Korea · UTokyo · Waseda',
      },
      links: {
        T19: 'T19 기록 보기',
        'Part Session': '파트 세션 보기',
        oTP: '프로젝트 보기',
        'Solution Challenge': '2023년 결과 보기',
        'Yonsei X Korea Demo Day': '데모데이 기록 보기',
        'The Bridge Hackathon': '해커톤 기록 보기',
      },
    },
    funnel: {
      caption: 'Solution Challenge 2023',
      steps: [
        { value: '3', label: 'Top 100 선정' },
        { value: '1', label: 'Top 10 파이널리스트' },
      ],
    },
    programArt: {
      yonsei: '연세대학교 엠블럼',
      korea: '고려대학교 엠블럼',
      flags: '깃대에 교차해 걸린 태극기와 일장기',
    },
    parts: {
      tag: '<parts />',
      title: '여섯 파트',
      intro:
        '모든 멤버는 한 파트에 속해 함께 공부하고, 워크숍을 열고, 만들어요.',
      partLink: '{part} 세션',
    },
    log: {
      tag: '<log />',
      title: '최근 세션',
      link: '모든 세션 보기',
      loading: '최근 세션을 불러오는 중',
      next: '다음 세션',
      nextEmpty: '예정된 세션이 없어요. 새 일정은 캘린더에 올라와요.',
      past: '지난 세션',
      emptyBody: '세션이 공개되면 여기에 표시돼요.',
    },
    releases: {
      tag: '<releases />',
      title: '최근 프로젝트',
      link: '모든 프로젝트 보기',
      loading: '최근 프로젝트를 불러오는 중',
      emptyBody: '프로젝트가 공개되면 여기에 표시돼요.',
    },
    people: {
      tag: '<members />',
      title: '함께하는 사람들',
      countOne: '{generation} 기수 멤버 {count}명',
      countMany: '{generation} 기수 멤버 {count}명',
      loading: '구성원을 불러오는 중',
      link: '구성원 보기',
    },
    join: {
      tag: '<join />',
      title: '함께 만들어요',
      lead: '여섯 파트 중 하나에 들어와 함께 배우고 만들어요.',
      facts: [
        { term: '대상', description: '연세대학교 학생' },
        {
          term: '경험',
          description: '관련 경험이 있는 학생을 위주로 선발해요',
        },
        { term: '선발 절차', description: '1차 서류 평가, 2차 면접 평가' },
        {
          term: '모집 시기',
          description:
            '매년 여름방학에 모집해요. 일정은 인스타그램에 가장 먼저 공지해요',
        },
        {
          term: '활동',
          description:
            '매주 화요일 19:00 T19 2시간(필수), 파트별 활동 매주 2시간',
        },
        {
          term: '활동 시간',
          description:
            '일주일에 최소 4시간이에요. 활동마다 개인 준비 시간이 더 필요해서 8시간 이상을 권장해요',
        },
      ],
      instagram: '인스타그램 팔로우',
      linkedin: 'LinkedIn',
      calendar: '캘린더 보기',
      partner: '강연, 후원, 공동 행사를 함께하고 싶다면 메일로 알려 주세요.',
    },
  },
}
