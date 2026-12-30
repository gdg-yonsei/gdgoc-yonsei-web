# For furture developers

안녕하세요. GDGoC Yonsei Website 개발자이자 GDGoC Yonsei 25-26 Organizer 전현우입니다. 이 프로젝트를 관리 및 유지하게 된 여러분들 모두 환영합니다. GDGoC Yonsei Official Website는 GDGoC Yonsei를 홍보하기 위한 웹사이트를 개발 및 유지하기 위한 프로젝트입니다.

## 개발 동기

인스타그램이라는 좋은 SNS가 존재하지만, 구글 및 네이버에서도 GDGoC Yonsei에 대한 정보를 접근할 수 있으면 좋겠다는 생각을 시작으로 이 프로젝트를 시작하게 되었습니다. 기존에도 선배 기수에서 만든 여러 웹사이트가 있었지만, GDGoC Yonsei를 홍보하는 웹사이트에 그치고 다른 아무런 기능이 없었습니다. 동아리에서 하는 활동을 기록하고 동아리 활동을 외부에 공개한다면 동아리 홍보에도 도움이 될 것이며 활동 기록을 통해 포트폴리오로 활용할 수 있을 것이라 생각하여 동아리 활동 아카이빙 기능도 추가하여 개발하였습니다.

## 개발 과정

초창기 모든 웹사이트 코드는 AI툴을 사용하지 않고 작성되었습니다. 더 아름다운 웹사이트 및 코드 최적화를 위해 AI 툴을 도입하였으며 현재 프로젝트의 상당 부분이 AI 툴에 의해 작성된 코드입니다. 기존 코드 및 뼈대는 유지하면서 필요한 기능을 AI툴을 사용하여 빠르게 개발하고, 개발한 결과를 검증하며 완성도 높은 웹사이트 개발을 위해 힘쓰고 있습니다. AI 툴은 정말 놀랍고 코드 작성이 매우 쉬워지지만, 자신도 이해하지 못하는 코드 사용은 지양하길 바랍니다.

## 운영 인프라

Cloudflare Workers: 웹사이트는 Cloudflare의 Worker `gdgoc-yonsei-web`에서 돌아가고, 데이터베이스는 Cloudflare D1 `gdgoc-yonsei-db`입니다. 접근 권한은 각 기수 오거나이저에게 문의 해주세요. 배포 방법은 [`architecture/ci-cd.md`](./architecture/ci-cd.md)에 있습니다.

Dokploy(이전 서버): 2026년 12월 30일 Cloudflare로 옮기기 전까지는 저의 개인 Oracle Server에서 Dokploy라는 Open Source CI/CD 툴로 웹사이트와 PostgreSQL을 운영했습니다. Cloudflare로 옮긴 기록과 되돌리는 방법은 [`cloudflare-cutover.md`](./cloudflare-cutover.md)에 있습니다.

Cloudflare R2 Bucket: 이미지 저장(`gdgoc-yonsei`)과 공개 페이지의 캐시 저장(`gdgoc-yonsei-response-store`)에 사용되고 있습니다. 이전 서버의 Dokploy 세팅 정보와 PostgreSQL 백업(하루에 한 번, 30개 유지)은 `gdgoc-yonsei-backup`에 있습니다. D1은 매일 `gdgoc-yonsei-db-backup`에 백업하고(최대 90일 유지), Cloudflare의 Time Travel로 최근 30일 안의 시점으로 되돌릴 수도 있습니다. 되살리는 방법은 [`handoff.md`](./handoff.md)의 "백업"에 있습니다.

yonsei.ac.kr 도메인: 연세대학교 정보통신처에서 제공하는 yonsei.ac.kr 도메인을 사용하고 있습니다. 2025년 3월 신청하여 2026년 11월까지 아무 문제 없이 사용하고 있습니다. 원래 학교 도메인 신청 후 1년 후에 갱신을 해야하지만 갱신을 하지 않았음에도 계속 사용할 수 있는것 같습니다. 만약 문제가 생길 경우 4기 오거나이저 전현우에게 문의해주세요. (웹사이트 구성원 정보 참조)

Google Analytics: GDGoC Yonsei 구글 계정으로 로그인하면 Analytics 정보를 확인할 수 있습니다.

Naver Search Advisor: 4기 오거나이저 개인 계정으로 등록되어 있습니다. 관련 설정이 필요할 경우 4기 오거나이저에게 문의해주세요.

Sentry: 4기 오거나이저 개인 계정으로 등록되어 있습니다. 관련 설정이 필요한 경우 4기 오거나이저에게 문의해주세요.

메일: Cloudflare Email Service로 `gdgoc.yonsei@moveto.kr`에서 보냅니다. 2026년 12월 30일 Resend에서 옮겼습니다. 발신 도메인 `moveto.kr`은 웹사이트와 같은 Cloudflare 계정에 등록되어 있습니다.

Github Auth: 4기 오거나이저 개인 계정으로 등록되어 있습니다. 관련 설정이 필요한 경우 4기 오거나이저에게 문의해주세요.

Google Auth: GDGoC Yonsei 구글 계정 Google Cloud 안에 설정해두었습니다.

## 마지막 남기는 말

공식 웹사이트는 금방 없어지고 다시 만들어지기 쉽습니다. 특히 AI툴이 발전하며 웹사이트 개발이 점점 쉬워질수록 기존 웹사이트를 고쳐 사용하는 것 보다 새로운 웹사이트를 개발하는 것이 더 쉽게 느껴질 수 있습니다. 하지만, 기존 코드를 이해하고 지속해서 유지보수 하는 것도 중요한 경험이라고 생각합니다. 이 프로젝트를 꾸준히 관리하며 운영하여 언젠가 gdg만 검색해도 우리 동아리 웹사이트가 검색 결과 최상단에 나오길 바라겠습니다.

궁금한 것이 있다면 편하게 연락주세요! GDGoC Yonsei 4기 오거나이저 전현우 드림.
