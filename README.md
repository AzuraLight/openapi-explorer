<!-- Language: **English** · [한국어](README.ko.md) -->

# OpenAPI Explorer

> Browse, search, and call any Swagger/OpenAPI gateway without leaving the editor.

A VS Code / Cursor extension that turns a live Swagger/OpenAPI spec into a sidebar
tree plus an embedded Swagger UI — no more opening the docs page in Chrome.

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/images/overview-light.png">
  <img src="docs/images/overview-dark.png" alt="OpenAPI Explorer: a gateway's springdoc groups, tags and endpoints in the sidebar tree, and the selected GET endpoint opened in the embedded Swagger UI beside it with Try it out filled in">
</picture>

![Clicking an endpoint in the tree opens it in Swagger UI, then Try it out sends the request through the extension and shows the JSON response](docs/images/tour.gif)

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/images/add-api-light.png">
  <img src="docs/images/add-api-dark.png" width="640" alt="Adding an API: a New API node in the tree and its settings tab in the editor with the spec URL and a Bearer token filled in">
</picture>

## Features

- **Sidebar tree** — each registered gateway is a top-level node (its address is shown, and
  credentials are managed from its right-click menu) → tags → endpoints, plus a `Webhooks` node
  for OpenAPI 3.1 webhooks and a `Models` node for DTOs. Method-colored icons.
- **Jump to Swagger UI** — click an endpoint or model and the embedded Swagger UI opens
  _beside_ your code (deep-link + scroll), without stealing focus (`preserveFocus`).
- **Try it out (via the extension)** — requests are sent from the extension host (Node),
  so they work **without CORS** and still apply your token, proxy, and private CA.
- **Embedded Swagger UI** — the familiar UI, served from bundled assets, so it works
  **offline / behind a firewall**.
- **Endpoint search palette** — fuzzy search by method / path / summary, then jump to it.
- **Code generation** — right-click a tree item to copy the response type (TypeScript, with
  dependent models, JSDoc, and envelope responses spelled out), a `fetch` / `axios` client function, or cURL.
- **Multiple gateways, managed like Explorer folders** — ＋ / right-click **Add API…**, **API Settings…**
  (name, URL, authentication), **Copy URL**, **Remove API**; stored in `swaggerViewer.specs`.
- **UI URL auto-discovery** — paste a `.../api-docs` (Swagger UI page) URL and the real spec
  (`/api-docs-json`, `/v3/api-docs`, …) is discovered automatically. springdoc groups
  (`/v3/api-docs/swagger-config`) appear as one node per group.
- **JSON, OpenAPI 3.x and Swagger 2.0** — including path-level parameters, Swagger 2
  `body`/`formData` parameters, and relative `servers` URLs. YAML specs are not read (since 1.3.0); use the
  spec's JSON URL (springdoc `/v3/api-docs`, NestJS `/{path}-json`).
- **Local spec files** — right-click a JSON file named like `openapi.json` / `swagger.json` / `api-docs.json`
  in the Explorer → **Add to OpenAPI Explorer**, or enter a `file://` URL in the API settings. Saving the
  file updates the tree and the open Swagger UI.
- **Corporate environments** — proxy, private CA certificate, `strictSSL` toggle, and an
  auth token stored in SecretStorage plus custom headers.

## Usage

1. Click **＋ Add API** in the OpenAPI view (or right-click an API → **Add API…**). A **New API** node appears
   and its settings tab opens in the editor: enter the spec or docs-page URL (`.../api-docs` works), an optional
   name, and a Bearer token or username & password if the spec needs one, then **Save** (or **Test Connection**
   first). The name defaults to the spec's title; closing the tab without saving removes the New API node.
   Right-click an API for **API Settings…** (`F2`), **Copy URL** or **Remove API** (`Delete` / `⌘⌫`).
2. Browse the tree, or hit **OpenAPI: Search Endpoints** (`Cmd/Ctrl+Alt+/`).
3. Click an endpoint to open it in Swagger UI; right-click for code generation.

For authenticated APIs, open the API's settings (**right-click the API → API Settings…**, or
**Set Auth Token** / **Set Username & Password** in the view's `···` menu or the palette — with no API
selected you pick one) and choose a Bearer token or an HTTP Basic username & password. Credentials are
stored per host in the OS keychain (SecretStorage) and sent as `Authorization: Bearer …` /
`Authorization: Basic …` only to that host; APIs on the same host share them. The tree shows a 🔑
marker (and the saved username) on APIs that have credentials.

## Configuration

| Setting                    | Default | Description                                                                                                                                                |
| -------------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `swaggerViewer.url`        | `""`    | Default spec URL. A UI page (`api-docs`) address auto-discovers the real spec.                                                                             |
| `swaggerViewer.specs`      | `[]`    | Register multiple gateways: `[{ "name": "Gateway", "url": "https://api.example.com/api-docs" }]`.                                                          |
| `swaggerViewer.headers`    | `{}`    | Extra HTTP headers sent when fetching the spec and with Try it out (see Security notes).                                                                   |
| `swaggerViewer.strictSSL`  | `true`  | Verify TLS certificates. Set `false` only for private-certificate environments.                                                                            |
| `swaggerViewer.caCertPath` | `""`    | Path to a corporate private CA certificate (PEM).                                                                                                          |
| `swaggerViewer.proxy`      | `""`    | Proxy URL. When empty, uses VS Code `http.proxy` or `HTTPS_PROXY`/`HTTP_PROXY`. Hosts in VS Code `http.noProxy` (when empty, `NO_PROXY`) bypass the proxy. |

> Settings keys keep the `swaggerViewer.*` prefix for backward compatibility.

`swaggerViewer.proxy` on older VS Code versions, with `http.proxySupport` at its default (`override`):

- **1.95 and earlier**: VS Code ignores it. Use `http.proxy` instead, or set `http.proxySupport` to `fallback`.
- **1.96 to 1.100**: it works, but CA certificates installed in the OS are not trusted. Set
  `swaggerViewer.caCertPath` for a private CA.

## Security notes

- Tokens and passwords are stored per host in the OS keychain (VS Code SecretStorage), never in
  settings files, and are only sent to the host they were saved for.
- Upgrading from 1.1.0 or earlier: the old global token is moved to your registered host if there is
  exactly one. With several hosts you are asked which host(s) it belongs to, and it is not sent until
  you choose.
- An `Authorization` or `Cookie` header you put in `swaggerViewer.headers` is sent with spec requests to
  **every** host. Prefer the per-host token command for credentials.
- Other headers in `swaggerViewer.headers` (e.g. `X-Api-Key`) are also sent to **every** host, including API
  servers on another origin and cross-origin redirect targets.
- `Authorization` / `Cookie` are **dropped on cross-origin redirects**. In Try it out, the stored token or
  password and these two headers from `swaggerViewer.headers` are only sent to the spec's own origin, so a
  malicious `servers` entry cannot exfiltrate them.
- Credentials you enter in Swagger UI yourself (**Authorize**) are sent to the selected API server, also when it
  is on another origin, as Swagger UI does.
- `strictSSL: false` is a temporary escape hatch for private-certificate environments — prefer
  `caCertPath` to pin the CA instead.

## Development

```bash
npm install
npm run build        # bundle dist/extension.js (esbuild)
npm run watch        # rebuild on change
npm run lint         # ESLint
npm run typecheck    # tsc --noEmit
npm test             # unit tests (node:test)
```

> The marketplace icon (`media/icon.png`) is a committed asset rendered from `media/icon.svg`.

Press `F5` (Run Extension) to launch an Extension Development Host for debugging.

```text
openapi-explorer/
├─ src/
│  ├─ extension.ts    # activation, commands
│  ├─ types.ts        # OpenAPI + structured types
│  ├─ apis/           # registered APIs (settings read / write), URL helpers
│  ├─ auth/           # per-host credentials (SecretStorage)
│  ├─ network/        # proxy / private CA / strictSSL / headers
│  ├─ spec/           # UI URL → real spec discovery + cache, local files, structuring
│  ├─ tree/           # sidebar tree
│  ├─ swaggerUi/      # embedded Swagger UI webview + proxied "Try it out"
│  ├─ settings/       # API settings tab, add / remove API
│  ├─ webview/        # shared by the webview pages (CSP nonce)
│  ├─ search/         # endpoint search
│  ├─ codegen/        # TS type / client / cURL generation
│  └─ */*.test.ts     # unit tests
├─ scripts/copy-swagger-ui.mjs   # copy bundled Swagger UI assets
├─ esbuild.mjs · tsconfig.json · eslint.config.mjs · .prettierrc.json
├─ .github/workflows/ci.yml
└─ media/             # icon.svg (source) → icon.png, openapi.svg (activity bar)
```

## Packaging (.vsix)

```bash
npm run package      # produces openapi-explorer-<version>.vsix
```

Install the `.vsix` via the Extensions panel `···` → **Install from VSIX…**, or
`cursor --install-extension openapi-explorer-<version>.vsix`.

## License

[MIT](LICENSE) © AzuraLight
