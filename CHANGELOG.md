# Changelog

All notable changes to this project are documented here. The format is based on
[Keep a Changelog](https://keepachangelog.com/) and this project adheres to
[Semantic Versioning](https://semver.org/).

## [1.4.0] - 2026-12-28

### Added

- **Webhooks** (OpenAPI 3.1) have a node of their own in the tree and are found by the search. TRACE operations and
  paths that are a `$ref` are listed too.
- An endpoint with several tags is listed under each of them.
- The Swagger UI panel follows the VS Code theme (dark, light, high contrast).
- Search tells which APIs it left out because they did not load.
- Errors from the network and from spec discovery are translated to Korean.

### Changed

- **The Swagger UI panel keeps its page until its tab is closed.** Since 1.2.1 the page was released while hidden,
  which lost Try it out inputs and responses. There is one panel, so one page stays in memory.
- Refresh also redraws the open Swagger UI, keeping the operation being viewed. A click in the tree afterwards does
  not draw it again.
- Removing an API asks first, and also removes the credentials of its host when no other API uses it.
- Spec discovery looks below the docs page's own service, then at the origin, and nowhere in between. When the
  service names a spec that cannot be read, needs a login, fails or does not exist, that is reported instead of
  showing another service's spec. `swagger-initializer.js`, `?configUrl=` and redirected docs pages are followed.
- Entries for the same API, also when only a slash at the end differs, are one node; removing it removes them all.

### Fixed

- **Security:** `${…}` and backticks in a path or server URL of a spec ran as code in the copied `fetch` / `axios`
  function, and the name of a multipart field could make the copied cURL command upload another local file.
- **Proxy and TLS:** `swaggerViewer.proxy` works with VS Code's default `http.proxySupport` (VS Code 1.96+);
  `strictSSL` and `caCertPath` also apply through a proxy; `http.noProxy` is respected.
- gzip, deflate and br responses are decoded. A response cut off midway, a timeout after it started and an invalid
  redirect are errors instead of never finishing.
- A changed or removed token applies to the open panel at once, and the answer to a request of an earlier page is no
  longer taken by a redrawn one.
- **Generated clients** send what the operation describes: query styles (`explode`, `deepObject`, Swagger 2
  `collectionFormat`), JSON, text and file bodies with their declared type, objects in multipart forms as JSON, and
  the `servers` of an operation or path. Text, file and empty responses are read as such. No body is sent with GET
  by `fetch`, which refuses it.
- **Generated types** follow percent-encoded references, references to references and to a property of a model.
  Unusual names and incomplete schemas give code that compiles; function names keep letters of any language.
- **cURL:** the example body follows Swagger UI's (media type examples, limits, `readOnly`,
  `additionalProperties`) and fits into one command-line argument; HEAD uses `-I`; Digest and mutual TLS have their
  own options.
- Specs with `null` or values of the wrong type (operations, parameters, `tags`, `security`, form fields) no longer
  break the tree or copying code.
- A spec needed in several places at once is downloaded once, and a load that was replaced by Refresh, or whose API
  was removed meanwhile, does not come back.
- Inline code in a description no longer covers the text of the line above it in the Swagger UI panel.
- An endpoint selected in the tree scrolls to the top of the Swagger UI panel also when it is near the end of the page.
- Crafted pages and specs (many unclosed `<script`, very long whitespace, models linked in circles) no longer stall
  the extension.

## [1.3.0] - 2026-11-16

### Added

- **Local spec files.** Right-click a JSON file named like `openapi.json`, `swagger.json` or `api-docs.json` in the
  Explorer → **Add to OpenAPI Explorer** (named from the spec's title), or enter a `file://` URL in the API
  settings. Saving the file updates the tree and the open Swagger UI. A local file is read only when the API is
  that file: a remote docs page or swagger-config that points at `file://` is refused.

### Removed

- **YAML specs are no longer read.** The YAML parser could stall the extension for minutes on a crafted
  document (one mapping with many keys: 40,000 keys took 11.6 s, 200,000 keys about 2.4 MB did not finish in
  minutes; the same in JSON takes milliseconds), and it doubled the bundle size. springdoc and NestJS also serve
  JSON by default (`/v3/api-docs`, `/{path}-json`); FastAPI and ASP.NET Core serve JSON only. A YAML spec now
  fails with a message that says so and names the URL, instead of loading another spec on the host. A springdoc
  setup whose primary group is YAML still shows its JSON groups.

## [1.2.1] - 2026-11-13

### Fixed

- **Try it out kept an old token.** After a token was changed or removed, the open Swagger UI panel still sent
  the old one. Credentials are no longer written into the page; the extension adds the current ones to each
  request.
- **A token could reach another host during discovery.** When a docs page or swagger-config pointed at a spec on
  another host, that host received the token saved for the first one. Each request now carries only its own
  host's credential.
- **`caCertPath` replaced the trusted CAs.** Setting a private CA made every other HTTPS gateway fail. The CA is
  now added to Node's trusted certificates, and a missing file is reported instead of being ignored.
- **`NO_PROXY` was ignored** for the `HTTP_PROXY`/`HTTPS_PROXY` environment proxy.
- **Redirects after POST** (303, and 301/302) repeated the POST with its body; they now continue as GET.
- **Operations without tags** did not open in Swagger UI when clicked in the tree.
- **Code generation** (checked against openapi-typescript 7.13.0, and the generated code compiles with
  `tsc --noEmit`): non-identifier property names are quoted; `nullable` and 3.1 type arrays give `| null`;
  `unknown` instead of `any`; `additionalProperties` become index signatures; top-level enum/allOf/array
  models are type aliases instead of empty interfaces; path variables like `{user-id}` are substituted and
  names are valid identifiers; header parameters are arguments; unset query parameters are left out; request
  bodies use TS types; `void` responses (e.g. 204) no longer call `res.json()`; multipart and form bodies use
  `FormData` / `URLSearchParams` (cURL: `-F` / `--data-urlencode`).
- README: the authentication steps and the code generation wording now match what the extension does.

### Performance

- Copying TypeScript/fetch/axios for specs with thousands of linked models no longer fails with a stack
  overflow (each model is emitted once); a generation error is shown instead of failing silently.
- Expanding many tags of a large spec no longer slows down quadratically (20,000 endpoints / 1,000 tags:
  about 15 s → under 1.5 s in tests).
- springdoc: the primary group's spec is fetched once instead of twice.
- HTTPS connections are reused (keep-alive) and the CA file is read once.
- Saving or removing one API reloads only that API (and APIs sharing its host's credentials), not all of them.
- The Swagger UI panel starts with tags collapsed and releases its page while hidden, restoring the operation
  being viewed when shown again. 10,000 endpoints: first render about 6.1 s → 0.8 s, page memory 593 MB →
  164 MB in tests.

### Changed

- The Swagger UI panel opens with every tag collapsed; selecting an operation or model in the tree opens it.
- Generated TypeScript follows openapi-typescript's output (see Fixed), so its shape differs from 1.2.0.

## [1.2.0] - 2026-11-11

### Added

- **Manage APIs like folders in the Explorer.** With nothing registered the view shows a short message and an
  **Add API** button, like the Explorer with no folder open. ＋ in the view title, or right-click an API →
  **Add API…**, puts a **New API** node in the tree and opens its **settings tab in the editor area**: spec URL,
  display name, and authentication (none / Bearer token / username & password) in one form, with **Test
  Connection** and **Save**. Saving checks the URL and names the API from the spec's title; closing the tab
  without saving removes the New API node. Registered APIs expand on click; right-click → **API Settings…**
  (`F2`), **Copy URL**, **Remove API** (`Delete` / `⌘⌫`). Saved secrets are never shown in the tab (an empty
  field keeps them). Edits are written back to the settings scope (workspace or user) that holds the entry.
  The top input box is no longer used for adding APIs or entering credentials.
- **Settings tab details** (following Postman / Insomnia / Bruno patterns): an eye button shows or hides the
  token or password being typed; a saved secret appears as a "Saved token ••••" row with **Delete** (applied on
  Save, with Undo); the tab title shows ● while there are unsaved changes, and closing with changes keeps them
  with a **Reopen** notification (webview tabs cannot ask before closing). A token saved before 1.1.1 is offered
  in each API's settings as **Use for this API** instead of a host picker.
- The palette commands **Clear Auth Token** / **Clear Username & Password** are removed: choose **None** or
  **Delete** in the API's settings.

- **YAML specs.** Specs are parsed as JSON or YAML regardless of the content type. Discovery also
  tries the YAML paths of springdoc (`/v3/api-docs.yaml`) and NestJS (`/{path}-yaml`). YAML alias
  expansion is capped (`maxAliasCount: 100`), so alias bombs are rejected.
- **springdoc groups.** When a Swagger UI page is backed by `/v3/api-docs/swagger-config` with
  `urls`, each group is shown as its own node under the gateway, and search covers every group.

### Changed

- **New icon:** `{ ⚡ }` — braces for the API document and a bolt for calling it from the editor, on Swagger UI's
  method green. The activity bar uses a matching monochrome version.
- README screenshots and a GIF tour, recorded from the real VS Code (`test/e2e/readme-images.ts`).
- **Set URL** and **Add Spec** are replaced by **Add API**. An existing `swaggerViewer.url` keeps working and is
  now listed next to `swaggerViewer.specs` (it used to be hidden as soon as `specs` had an entry); it is
  never rewritten automatically — renaming or editing it moves it into `specs`.

### Fixed

- API settings edge cases found by testing and an independent review: saving twice quickly no longer adds the
  API twice; cancelling while a save is checking the URL no longer saves it; changing an API's URL to another
  host carries its credentials over; Test Connection no longer writes the stored secrets (it used to put trial
  values there briefly); Bearer with no token is reported; a URL with or without a trailing `/` counts as the
  same API; a removed API's unsaved draft is dropped; editing an API that was removed meanwhile is reported; a
  new API is added to the user-settings list when that is where the list lives; a clipboard URL containing
  credentials is not prefilled. The tab notes when credentials are shared with other APIs on the same host.
- Response JSON in Swagger UI was unreadable in light themes (VS Code's default webview `code` color made it
  dark-on-dark).
- A spec URL that answers `401`/`403` now reports "Login required" instead of silently falling back to
  another spec on the same host.
- Path-level `parameters` now apply to every operation under the path; an operation parameter with
  the same name and location overrides it.
- Swagger 2.0: `in: body` and `in: formData` parameters become the request body (content type from
  `consumes`), and `responses.*.schema` is used for the response type. Previously the body was
  missing and the response type was `void`.
- Base URLs: relative `servers` URLs are resolved against the spec URL, and server variables use
  their defaults in generated code. Previously a server path such as `/api/v1` was dropped. Swagger UI
  receives absolute server URLs and keeps `{variables}` so you can still pick their values.
- `summary`/`description` next to a `$ref` override the referenced ones (OpenAPI 3.1).

## [1.1.1] - 2026-11-10

### Security

- **Bearer tokens are now stored per host.** Previously a single token was sent to every registered
  gateway, and it also hid any per-host Basic credentials. Set or clear a token from a gateway node's
  right-click menu, or from the palette with a host picker. A token saved by 1.1.0 is moved to the
  registered host if there is exactly one; with several hosts you are asked which host(s) it belongs
  to, and it is not sent until you choose.

### Fixed

- Opening a different spec on the same origin (e.g. two services behind one gateway) now re-renders
  Swagger UI. Previously the tab title changed but the old spec stayed on screen.
- Try it out: multipart/form-data uploads are sent as real multipart bodies (they were sent as the text
  `[object FormData]`), and binary responses such as images or files are no longer corrupted.
- Clicking an endpoint in the tree now expands it in Swagger UI, including tags with spaces and
  operationIds with special characters.
- Specs served with a UTF-8 BOM are now parsed.

## [1.1.0] - 2026-07-03

### Added

- **HTTP Basic auth** — for specs whose URL itself requires a login (returns `401`). New commands **OpenAPI: Set Username & Password** / **Clear Username & Password** store credentials in SecretStorage and send them as `Authorization: Basic …` when fetching the spec and for Try-it-out. Credential precedence: custom `Authorization` header > Bearer token > Basic.
- **Per-host credentials, managed from the tree** — Basic credentials are keyed by host, so multiple registered gateways can each have their own login. Right-click a gateway node to **Set/Clear Username & Password** for that host directly, and the node shows a 🔑 marker with the saved username. The palette command still lets you apply one pair to multiple hosts at once (multi-select) for gateways that share a login.
- Clearer error when a spec URL returns `401`/`403`: the tree now hints to set a username & password instead of a generic "spec not found".

## [1.0.0] - 2026-06-26

First public release.

### Added

- **Sidebar tree** — browse tags → endpoints with method-colored icons, plus a `Models` node for DTOs.
- **Embedded Swagger UI** — served from bundled `swagger-ui-dist` assets, so it works offline / behind a firewall. Clicking an endpoint or model opens the UI _beside_ the editor and deep-links to it without stealing focus.
- **Try it out (via the extension)** — requests are sent from the extension host (Node), so they work without CORS and still apply the configured token, proxy, and private CA.
- **Endpoint search palette** — fuzzy search by method / path / summary (`Ctrl+Alt+/`, macOS `Cmd+Alt+/`), across all registered specs.
- **Code generation** — right-click a tree item to copy a TypeScript response type (with dependent models, JSDoc, and envelope unwrapping), a `fetch` / `axios` client function, or a cURL command.
- **Multiple gateways** — register several specs in `swaggerViewer.specs` and switch per service.
- **UI URL auto-discovery** — paste a `.../api-docs` page URL and the real spec (`/api-docs-json`, `/v3/api-docs`, …) is discovered automatically.
- **Corporate networks** — proxy, private CA certificate, `strictSSL` toggle, auth token in SecretStorage, and custom headers.
- **Localization** — English (default) and Korean, following the editor display language.
- **Identity** — a Swagger-style API mark (ring + node) on Swagger green (`#49cc90`) for the marketplace icon, and a matching monochrome activity-bar icon.

### Security

- Credentials (`Authorization` / `Cookie` / `Proxy-Authorization`) are dropped on cross-origin redirects, matching standard browser `fetch` behavior.
- Try-it-out only sends the token/cookies to the spec's own origin, so a malicious `servers` entry cannot exfiltrate a token.
- Response bodies are capped (25 MB) to prevent memory pressure from huge responses.
- Webview CSP narrowed (`img-src` no longer allows arbitrary `https:`).

[1.4.0]: https://github.com/AzuraLight/openapi-explorer/releases/tag/v1.4.0
[1.3.0]: https://github.com/AzuraLight/openapi-explorer/releases/tag/v1.3.0
[1.2.1]: https://github.com/AzuraLight/openapi-explorer/releases/tag/v1.2.1
[1.2.0]: https://github.com/AzuraLight/openapi-explorer/releases/tag/v1.2.0
[1.1.1]: https://github.com/AzuraLight/openapi-explorer/releases/tag/v1.1.1
[1.0.0]: https://github.com/AzuraLight/openapi-explorer/releases/tag/v1.0.0
