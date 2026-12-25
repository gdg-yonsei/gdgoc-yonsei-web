# 학교 DNS 변경 요청 (`gdgoc.yonsei.ac.kr`)

두 번에 나눠 요청한다. **1차는 지금 넣어도 현재 사이트에 영향이 없다.** 2차는 새 사이트 검증과 데이터 이전이
끝난 뒤, 1차 레코드로 Cloudflare 상태가 Active가 된 것을 확인하고 요청한다.

## 1차: 추가 (기존 레코드는 그대로)

| 종류  | 이름                                     | 값                                                       |
| ----- | ---------------------------------------- | -------------------------------------------------------- |
| TXT   | `_cf-custom-hostname.gdgoc.yonsei.ac.kr` | `957d528c-40df-4d45-b465-4d0dcabf4926`                   |
| CNAME | `_acme-challenge.gdgoc.yonsei.ac.kr`     | `gdgoc.yonsei.ac.kr.a10848826bb659c7.dcv.cloudflare.com` |

- TXT는 도메인 소유 확인, CNAME은 HTTPS 인증서 발급과 자동 갱신에 쓴다. 전환 뒤에도 CNAME은 지우지 않는다.
- `_acme-challenge` 이름에 TXT를 함께 넣지 않는다(위임이 동작하지 않는다).

## 2차: 교체 (전환 당일)

| 작업 | 종류  | 이름                 | 값                |
| ---- | ----- | -------------------- | ----------------- |
| 삭제 | A     | `gdgoc.yonsei.ac.kr` | `129.154.50.184`  |
| 추가 | CNAME | `gdgoc.yonsei.ac.kr` | `gdgoc.moveto.kr` |

같은 이름에 A와 CNAME을 함께 둘 수 없으므로 반드시 A를 지우고 CNAME을 넣는다.

## 확인

```sh
dig +short TXT _cf-custom-hostname.gdgoc.yonsei.ac.kr
dig +short CNAME _acme-challenge.gdgoc.yonsei.ac.kr
```

Cloudflare `moveto.kr` → SSL/TLS → 사용자 설정 호스트 이름에서 호스트 이름과 인증서가 모두 활성인지 본다.
오래 등록되지 않으면 Cloudflare가 확인을 멈춘다. 그때는 같은 화면에서 새로고침하고, TXT 값이 바뀌었는지 다시 본다.
