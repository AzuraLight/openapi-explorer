<!-- 언어: [English](README.md) · **한국어** -->

# OpenAPI Explorer

> 에디터를 벗어나지 않고 Swagger/OpenAPI 게이트웨이를 탐색·검색·호출합니다.

라이브 Swagger/OpenAPI 스펙을 사이드바 트리 + 내장 Swagger UI로 보여주는 VS Code / Cursor
익스텐션. 더 이상 크롬으로 Swagger UI 페이지를 열 필요가 없습니다.

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/images/overview-light.png">
  <img src="docs/images/overview-dark.png" alt="OpenAPI Explorer: 사이드바 트리에 게이트웨이의 springdoc 그룹·태그·엔드포인트가 보이고, 고른 GET 엔드포인트가 옆의 내장 Swagger UI에 Try it out 상태로 열려 있다">
</picture>

![트리에서 엔드포인트를 누르면 Swagger UI에서 열리고, Try it out이 확장을 거쳐 요청을 보내 JSON 응답을 보여 준다](docs/images/tour.gif)

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/images/add-api-light.png">
  <img src="docs/images/add-api-dark.png" width="640" alt="API 추가: 트리의 새 API 노드와 편집 영역의 설정 탭. 스펙 주소와 Bearer 토큰을 입력한 모습">
</picture>

## 기능

- **사이드바 트리** — 등록한 게이트웨이가 각각 최상단 노드로 표시(주소 노출, 우클릭 메뉴에서 자격증명 관리)
  → 태그 → 엔드포인트, `Webhooks` 노드로 OpenAPI 3.1 웹훅, `Models` 노드로 DTO 목록. 메서드별 색상 아이콘.
- **Swagger UI 점프** — 엔드포인트/모델 클릭 시 내장 Swagger UI가 코드 **옆(Beside)** 에 열려
  해당 위치로 딥링크/스크롤되며, 포커스를 뺏지 않습니다(`preserveFocus`).
- **Try it out (확장 경유)** — 요청을 확장 호스트(Node)에서 직접 보내므로 **CORS 없이** 동작하고
  토큰·프록시·사설 CA가 그대로 적용됩니다.
- **Swagger UI 임베드** — 익숙한 UI를 번들 에셋으로 렌더 → **오프라인/방화벽 환경 OK**.
- **엔드포인트 검색 팔레트** — 메서드/경로/요약 퍼지 검색 후 바로 점프(`Cmd/Ctrl+Alt+/`).
- **코드 생성** — 트리 항목 우클릭으로 응답 타입(TS, 의존 모델·JSDoc·래퍼 응답 전개) /
  `fetch`·`axios` 호출 함수 / cURL 복사.
- **다중 게이트웨이를 탐색기 폴더처럼 관리** — ＋ / 우클릭 **API 추가…**, **API 설정…**(이름·주소·인증),
  **주소 복사**, **API 제거**. `swaggerViewer.specs`에 저장됩니다.
- **UI URL 자동 변환** — `.../api-docs`(Swagger UI 페이지) 주소를 넣어도 실제 스펙
  (`/api-docs-json`, `/v3/api-docs` 등)을 자동 탐색. springdoc 그룹
  (`/v3/api-docs/swagger-config`)은 그룹마다 노드로 표시.
- **JSON, OpenAPI 3.x·Swagger 2.0** — path 단위 파라미터, Swagger 2의 `body`/`formData`
  파라미터, 상대 경로 `servers` 포함. YAML 스펙은 읽지 않습니다(1.3.0부터). 스펙의 JSON 주소를 쓰세요
  (springdoc `/v3/api-docs`, NestJS `/{path}-json`).
- **로컬 스펙 파일** — 탐색기에서 `openapi.json` / `swagger.json` / `api-docs.json` 같은 이름의 JSON 파일을
  우클릭 → **OpenAPI Explorer에 추가**, 또는 API 설정에 `file://` 주소를 입력합니다. 파일을 저장하면 트리와
  열린 Swagger UI가 바뀝니다.
- **사내 환경 지원** — 프록시, 사설 CA 인증서, `strictSSL` 토글, 인증 토큰(SecretStorage)·커스텀 헤더.

## 사용법

1. OpenAPI 패널의 **＋ API 추가**(또는 API 우클릭 → **API 추가…**)를 누르면 트리에 **새 API** 노드가 생기고
   오른쪽 편집 영역에 설정 탭이 열립니다. 스펙 또는 문서 페이지 URL(`.../api-docs` 가능), 이름(선택), 필요하면
   Bearer 토큰이나 아이디·비밀번호를 넣고 **저장**합니다(먼저 **연결 확인**도 가능). 이름은 비워 두면 스펙 제목을 쓰고,
   저장하지 않고 탭을 닫으면 새 API 노드는 사라집니다. API를 우클릭하면 **API 설정…**(`F2`), **주소 복사**,
   **API 제거**(`Delete` / `⌘⌫`)가 있습니다.
2. 트리를 탐색하거나 **OpenAPI: 엔드포인트 검색**(`Cmd/Ctrl+Alt+/`)을 사용합니다.
3. 엔드포인트를 클릭해 Swagger UI에서 열고, 우클릭으로 코드를 생성합니다.

인증이 필요한 API는 API 설정을 여세요(**API 우클릭 → API 설정…**, 또는 뷰 `···` 메뉴·팔레트의 **인증 토큰 설정** /
**아이디/비밀번호 설정** — 선택한 API가 없으면 API를 고릅니다). 여기서 Bearer 토큰이나 HTTP Basic 아이디·비밀번호를
넣습니다. 인증 정보는 호스트별로 OS 키체인(SecretStorage)에 저장되어 그 호스트에만 `Authorization: Bearer …` /
`Authorization: Basic …` 으로 전송되고, 같은 호스트의 API끼리 함께 씁니다. 인증 정보가 있는 API에는 트리에 🔑 표시(와
저장된 아이디)가 나타납니다.

## 설정

| 설정                       | 기본값 | 설명                                                                                                                                                              |
| -------------------------- | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `swaggerViewer.url`        | `""`   | 기본 스펙 URL. UI 페이지(`api-docs`) 주소도 자동 탐색됩니다.                                                                                                      |
| `swaggerViewer.specs`      | `[]`   | 다중 게이트웨이 등록: `[{ "name": "Gateway", "url": "https://api.example.com/api-docs" }]`.                                                                       |
| `swaggerViewer.headers`    | `{}`   | 스펙 요청과 Try it out에 추가할 HTTP 헤더(보안 메모 참고).                                                                                                        |
| `swaggerViewer.strictSSL`  | `true` | TLS 인증서 검증. 사설 인증서 환경에서만 `false`.                                                                                                                  |
| `swaggerViewer.caCertPath` | `""`   | 사내 사설 CA 인증서(PEM) 경로.                                                                                                                                    |
| `swaggerViewer.proxy`      | `""`   | 프록시 URL. 비우면 VS Code `http.proxy` 또는 `HTTPS_PROXY`/`HTTP_PROXY` 사용. VS Code `http.noProxy`(비어 있으면 `NO_PROXY`)의 호스트는 프록시를 거치지 않습니다. |

> 설정 키는 기존 호환을 위해 `swaggerViewer.*` 접두사를 유지합니다.

이전 VS Code에서 `http.proxySupport`가 기본값(`override`)일 때 `swaggerViewer.proxy`의 동작:

- **1.95 이하**: VS Code가 이 설정을 무시합니다. 대신 `http.proxy`를 쓰거나 `http.proxySupport`를 `fallback`으로 바꾸세요.
- **1.96~1.100**: 적용되지만 OS에 설치된 CA 인증서는 신뢰하지 않습니다. 사설 CA는 `swaggerViewer.caCertPath`로
  지정하세요.

## 보안 메모

- 토큰과 비밀번호는 설정 파일이 아니라 OS 키체인(VS Code SecretStorage)에 호스트별로 저장되고,
  저장한 그 호스트에만 전송됩니다.
- 1.1.0 이하에서 올리는 경우: 예전 전역 토큰은 등록된 호스트가 하나뿐이면 그 호스트로 옮겨집니다.
  여러 개면 어느 호스트용인지 묻고, 고르기 전에는 보내지 않습니다.
- `swaggerViewer.headers` 에 직접 넣은 `Authorization`·`Cookie` 헤더는 **모든** 호스트로 가는 스펙 요청에 붙습니다.
  자격 증명은 호스트별 토큰 명령을 쓰세요.
- `swaggerViewer.headers` 의 다른 헤더(예: `X-Api-Key`)도 **모든** 호스트로 전송됩니다. 다른 origin의 API 서버와
  크로스-오리진 리다이렉트 대상도 포함됩니다.
- `Authorization`/`Cookie`는 **크로스-오리진 리다이렉트 시 제거**됩니다. Try it out에서 저장된 토큰과 비밀번호,
  `swaggerViewer.headers` 에 넣은 이 두 헤더는 스펙의 origin으로만 전송됩니다 → 악의적 `servers` 항목으로
  유출되지 않습니다.
- Swagger UI에 직접 입력한 인증 정보(**Authorize**)는 Swagger UI와 같이, 고른 API 서버가 다른 origin이어도
  그 서버로 전송됩니다.
- `strictSSL: false`는 사설 인증서 환경의 임시 우회용입니다. 가능하면 `caCertPath`로 CA를 지정하세요.

## 개발

```bash
npm install
npm run build        # dist/extension.js 번들 (esbuild)
npm run watch        # 변경 시 자동 빌드
npm run lint         # ESLint
npm run typecheck    # tsc --noEmit
npm test             # 단위 테스트 (node:test)
```

> 마켓플레이스 아이콘(`media/icon.png`)은 `media/icon.svg`에서 렌더해 커밋한 정적 에셋입니다.

`F5`(Run Extension)로 Extension Development Host를 띄워 디버깅합니다.

## 패키징 (.vsix)

```bash
npm run package      # openapi-explorer-<version>.vsix 생성
```

`.vsix`는 확장 패널 `···` → **Install from VSIX…** 또는
`cursor --install-extension openapi-explorer-<version>.vsix` 로 설치합니다.

## 라이선스

[MIT](LICENSE) © AzuraLight
