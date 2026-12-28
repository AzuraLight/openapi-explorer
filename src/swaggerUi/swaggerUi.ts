// Swagger UI webview — renders with bundled swagger-ui-dist assets (offline/firewall safe).
// The spec is injected inline to avoid CORS when loading the document,
// and "Try it out" calls proxy the webview's fetch through the extension (node) to bypass CORS
// (the webview origin is vscode-webview://, so cross-origin fetch is blocked by CORS and yields "Failed to fetch").
import * as vscode from "vscode";
import { originOf } from "../apis/url";
import { request as httpRequest, stripSensitiveHeaders, type HttpOptions } from "../network/http";
import { withWebhooksInlined } from "../spec/model";
import { absoluteServerTemplate } from "../spec/servers";
import type { OpenApiSpec } from "../types";
import { makeNonce } from "../webview/nonce";

export type FocusTarget =
  | { kind: "operation"; tag: string; operationId?: string; method: string; path: string }
  | { kind: "model"; name: string };

let panel: vscode.WebviewPanel | null = null;
let currentSpecUrl = ""; // spec the current panel is showing (re-render if different)
let currentSpec: OpenApiSpec | null = null; // its loaded object — a reload (Refresh, file change) gives a new one
let currentBase = ""; // that spec's origin — credentials are only sent to this origin
// Builds the options (token/proxy/CA) from the settings current at that moment; the message handler calls it
// for each request, so a changed or removed token applies to the open panel.
let currentHttpOptions: () => Promise<HttpOptions> = async () => ({});

// URL of the spec the open panel shows ("" when closed).
export function shownSpecUrl(): string {
  return panel ? currentSpecUrl : "";
}

export function openSwaggerUi(
  context: vscode.ExtensionContext,
  spec: OpenApiSpec,
  title: string,
  baseUrl: string,
  httpOptions: () => Promise<HttpOptions>,
  focus?: FocusTarget
): void {
  currentHttpOptions = httpOptions;
  const specWithServers = ensureServers(withWebhooksInlined(spec), baseUrl);
  const base = originOf(baseUrl) ?? baseUrl;
  const mediaRoot = vscode.Uri.joinPath(context.extensionUri, "media", "swagger-ui");

  const isNew = !panel;
  if (!panel) {
    panel = vscode.window.createWebviewPanel(
      "swaggerUi",
      title,
      { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
      // The page stays alive in a background tab: Try it out inputs and responses are kept until the tab is
      // closed. That costs memory for one page at most, since there is only one panel.
      { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [mediaRoot] }
    );
    panel.onDidDispose(() => {
      panel = null;
      currentSpecUrl = "";
      currentSpec = null;
      currentBase = "";
    });
    panel.webview.onDidReceiveMessage((msg) => handleMessage(msg));
  }

  const webview = panel.webview;
  panel.title = title;

  // Same spec: don't redraw, just move focus (preserve state). Different spec — even on the
  // same origin, e.g. two services behind one gateway — re-render.
  if (isNew || baseUrl !== currentSpecUrl || spec !== currentSpec) {
    const asset = (f: string) => webview.asWebviewUri(vscode.Uri.joinPath(mediaRoot, f)).toString();
    const nonce = makeNonce();
    const csp =
      `default-src 'none'; ` +
      `style-src ${webview.cspSource} 'unsafe-inline'; ` +
      `script-src 'nonce-${nonce}'; ` +
      `img-src ${webview.cspSource} data:; ` +
      `font-src ${webview.cspSource};`;
    webview.html = render(asset, csp, nonce, specWithServers, focus);
    currentSpecUrl = baseUrl;
    currentSpec = spec;
    currentBase = base;
  } else if (focus) {
    webview.postMessage({ type: "focus", focus });
  }

  panel.reveal(vscode.ViewColumn.Beside, true);
}

// Execute the webview's proxied fetch in node and return the result (CORS bypass + token/proxy/CA applied).
async function handleMessage(msg: any): Promise<void> {
  if (!panel || msg?.type !== "swaggerFetch") return;
  // The panel may be closed (and another one opened) while the request runs: the result is then dropped.
  const from = panel;
  const reply = (m: object) => {
    if (panel === from) from.webview.postMessage({ type: "swaggerFetchResult", ...m });
  };
  // body: text body; bodyBase64: binary/multipart body serialized by the webview.
  const { id, url, method, headers, body, bodyBase64 } = msg;
  try {
    // Stored/configured Authorization and cookies are only sent to the spec's origin (prevents credential leakage
    // to other hosts). What the user entered in Swagger UI goes to the API server as is, like Swagger UI itself
    // (https://github.com/swagger-api/swagger-js/blob/master/src/execute/oas3/build-request.js).
    const sameOrigin = (originOf(url) ?? url) === currentBase;
    const httpOptions = await currentHttpOptions();
    const baseHeaders = sameOrigin ? httpOptions.headers : stripSensitiveHeaders(httpOptions.headers);
    const result = await httpRequest(
      { ...httpOptions, headers: { ...baseHeaders, ...(headers || {}) } },
      {
        method: method || "GET",
        url,
        body: typeof bodyBase64 === "string" ? Buffer.from(bodyBase64, "base64") : body || undefined,
      }
    );
    const safeHeaders = { ...result.headers };
    for (const k of Object.keys(safeHeaders)) {
      if (/^(content-encoding|content-length|transfer-encoding)$/i.test(k)) delete safeHeaders[k];
    }
    reply({
      id,
      status: result.status,
      headers: safeHeaders,
      bodyBase64: result.bodyBytes.toString("base64"), // binary-safe; decoded in the webview
    });
  } catch (e: any) {
    reply({ id, error: e?.message ?? String(e) });
  }
}

// OpenAPI 3: inject servers / Swagger 2: inject host+schemes (only when missing)
function ensureServers(spec: OpenApiSpec, baseUrl: string): OpenApiSpec {
  let u: URL;
  try {
    u = new URL(baseUrl);
  } catch {
    return spec;
  }
  // A local file has no server to point at: keep the spec's own servers as written.
  if (u.protocol === "file:") return spec;
  if (spec.swagger) {
    if ((spec as any).host) return spec;
    return { ...spec, host: u.host, schemes: [u.protocol.replace(":", "")] } as OpenApiSpec;
  }
  // The spec is injected inline, so Swagger UI has no document URL to resolve relative
  // servers against (it would use the webview origin). Make them absolute here.
  const servers = (spec.servers || [])
    .map((s) => ({ ...s, url: absoluteServerTemplate(s.url ?? "", baseUrl) }))
    .filter((s): s is typeof s & { url: string } => !!s.url);
  return { ...spec, servers: servers.length ? servers : [{ url: u.origin }] } as OpenApiSpec;
}

function render(
  asset: (f: string) => string,
  csp: string,
  nonce: string,
  spec: OpenApiSpec,
  focus?: FocusTarget
): string {
  const specJson = JSON.stringify(spec).replace(/</g, "\\u003c");
  const focusJson = JSON.stringify(focus ?? null).replace(/</g, "\\u003c");
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="${csp}" />
  <link rel="stylesheet" href="${asset("swagger-ui.css")}" />
  <style nonce="${nonce}">
    body { margin: 0; background: #fff; }
    html.dark-mode body { background: #1c2022; } /* swagger-ui.css's own html.dark-mode background */
    .topbar { display: none; }
    /* VS Code's default webview styles color every <code> with --vscode-textPreformat-foreground
       (#3b3b3b in Light Modern). Swagger UI colors its dark <pre> blocks but not the <code> inside,
       so response JSON turned dark-on-dark. Let it inherit the <pre>'s color. */
    #swagger-ui pre code { color: inherit; }
    /* swagger-ui.css pads code within a sentence by 5px above and below, more than the line has room for:
       its background, opaque in dark mode, covered the text of the line above. */
    #swagger-ui :is(.markdown, .renderedMarkdown) :not(pre) > code { padding-block: 1px; }
  </style>
</head>
<body>
  <div id="swagger-ui"></div>
  <script nonce="${nonce}" src="${asset("swagger-ui-bundle.js")}"></script>
  <script nonce="${nonce}" src="${asset("swagger-ui-standalone-preset.js")}"></script>
  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();

    // Swagger UI's dark mode follows the VS Code theme, which is a class of <body> (a light high-contrast
    // theme has vscode-high-contrast too). <html> is watched as well: Swagger UI's top bar, hidden here,
    // sets dark-mode by the OS theme when it starts.
    function applyTheme() {
      const c = document.body.classList;
      const dark = c.contains("vscode-dark") || (c.contains("vscode-high-contrast") && !c.contains("vscode-high-contrast-light"));
      const html = document.documentElement.classList;
      if (html.contains("dark-mode") !== dark) html.toggle("dark-mode", dark);
    }
    applyTheme();
    for (const el of [document.body, document.documentElement])
      new MutationObserver(applyTheme).observe(el, { attributes: true, attributeFilter: ["class"] });

    // Configured headers and the stored credential are added by the extension for each request
    // (handleMessage), from the settings current at that moment — never written into this page.

    // Proxy Try it out calls (arbitrary API origin) through the extension (node) to bypass CORS.
    const origFetch = window.fetch.bind(window);
    const pending = new Map();
    // Request ids differ from page to page: a redrawn page must not take the answer to a request of the
    // page before it.
    const page = "${makeNonce()}";
    let seq = 0;
    window.fetch = function (input, init) {
      const url = typeof input === "string" ? input : input && input.url;
      if (!url || !/^https?:/i.test(url)) return origFetch(input, init);
      const req = typeof input === "object" ? input : {};
      const method = (init && init.method) || req.method || "GET";
      const headers = {};
      const collect = (h) => {
        if (!h) return;
        if (typeof h.forEach === "function" && !Array.isArray(h)) h.forEach((v, k) => (headers[k] = v));
        else if (Array.isArray(h)) h.forEach(([k, v]) => (headers[k] = v));
        else Object.assign(headers, h);
      };
      collect(req.headers);
      collect(init && init.headers);
      const id = page + ++seq;
      return serializeBody(input, init, method, headers).then(
        (body) =>
          new Promise((resolve, reject) => {
            pending.set(id, { resolve, reject, url });
            vscode.postMessage(Object.assign({ type: "swaggerFetch", id, url, method, headers }, body));
          })
      );
    };

    // Text bodies go as-is. FormData/Blob/URLSearchParams/binary bodies are serialized by the
    // browser itself (new Request) — which also yields the multipart boundary — and sent as base64.
    async function serializeBody(input, init, method, headers) {
      const raw = init && init.body != null ? init.body : null;
      if (raw == null && !(input instanceof Request)) return {};
      if (typeof raw === "string") return { body: raw };
      if (/^(GET|HEAD)$/i.test(method)) return {};
      const req = new Request(input instanceof Request ? input : "http://localhost/", { method, body: raw });
      const bytes = new Uint8Array(await req.arrayBuffer());
      const type = req.headers.get("content-type");
      // For FormData the browser-generated type carries the boundary and must win.
      if (type && (raw instanceof FormData || !hasHeader(headers, "content-type"))) {
        for (const k of Object.keys(headers)) if (k.toLowerCase() === "content-type") delete headers[k];
        headers["Content-Type"] = type;
      }
      return bytes.length ? { bodyBase64: toBase64(bytes) } : {};
    }
    function hasHeader(h, name) {
      return Object.keys(h).some((k) => k.toLowerCase() === name);
    }
    function toBase64(bytes) {
      let s = "";
      for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
      return btoa(s);
    }
    function fromBase64(b64) {
      const s = atob(b64 || "");
      const out = new Uint8Array(s.length);
      for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
      return out;
    }

    window.addEventListener("message", (e) => {
      const m = e.data || {};
      if (m.type === "swaggerFetchResult") {
        const p = pending.get(m.id);
        if (!p) return;
        pending.delete(m.id);
        if (m.error) { p.reject(new TypeError(m.error)); return; }
        // Null-body statuses must not be given a body (the Response constructor throws).
        const nullBody = [101, 204, 205, 304].includes(m.status);
        const resp = new Response(nullBody ? null : fromBase64(m.bodyBase64), { status: m.status, headers: m.headers || {} });
        try { Object.defineProperty(resp, "url", { value: p.url }); } catch (_) {}
        p.resolve(resp);
      } else if (m.type === "focus") {
        doFocus(m.focus);
      }
    });

    // DOM ids as Swagger UI builds them (swagger-ui 5.x; verified against the bundled 5.32.6):
    //   id = escapeDeepLinkPath(["operations", tag, operationId].join("-"))
    //   operationId: as written in the spec; when absent, method + path with \\W → "_"
    //   escapeDeepLinkPath: trim, whitespace → "_", then CSS.escape
    function swaggerOpId(f) {
      if (f.operationId && f.operationId.replace(/\\s/g, "").length) return f.operationId;
      return f.method.toLowerCase() + f.path.replace(/\\W/g, "_");
    }
    function escapeDeepLinkPath(s) {
      return CSS.escape(String(s).trim().replace(/\\s/g, "_"));
    }

    // Scroll to and expand the operation/model selected in the tree (poll briefly since rendering is async).
    // Tags and the Models section start collapsed (docExpansion "none"), and Swagger UI renders their
    // content only when opened — so open the section first.
    let timer; // of the last selection: an earlier one that is still waiting must not scroll away from it
    function doFocus(focus) {
      if (!focus) return;
      clearInterval(timer);
      let n = 0;
      let toggled = false;
      timer = setInterval(() => {
        n++;
        let el = null;
        if (focus.kind === "operation") {
          const section = document.getElementById(escapeDeepLinkPath("operations-tag-" + focus.tag));
          if (section && section.getAttribute("data-is-open") === "false") section.click();
          el = document.getElementById(escapeDeepLinkPath(["operations", focus.tag, swaggerOpId(focus)].join("-")));
        } else if (focus.kind === "model") {
          el = document.getElementById("model-" + focus.name);
          const models = document.querySelector("section.models");
          if (!el && models && !models.classList.contains("is-open")) {
            const ctl = models.querySelector(".models-control");
            if (ctl) ctl.click();
          }
        }
        if (el) {
          // Kept by VS Code when the page is redrawn (Refresh, a changed spec file).
          vscode.setState({ focus });
          if (focus.kind === "operation") {
            if (!toggled && !el.classList.contains("is-open")) {
              // swagger-ui 5 toggles on this button; the .opblock-summary container has no handler.
              const ctl = el.querySelector(".opblock-summary-control");
              if (ctl) ctl.click();
            }
            toggled = true;
            // Until its content is there, the page may be too short to scroll the operation to the top.
            const body = el.querySelector(".opblock-body");
            if ((!body || body.querySelector(".opblock-loading-animation")) && n <= 25) return;
          }
          clearInterval(timer);
          el.scrollIntoView({ behavior: "smooth", block: "start" });
        } else if (n > 25) {
          clearInterval(timer);
        }
      }, 120);
    }

    const spec = ${specJson};
    // A focus from the tree wins; otherwise what was being viewed before the page was redrawn.
    const initialFocus = ${focusJson} || (vscode.getState() || {}).focus || null;
    window.ui = SwaggerUIBundle({
      spec,
      dom_id: "#swagger-ui",
      deepLinking: true,
      // Start collapsed: only tag headers are rendered up front, which keeps large specs fast and small
      // (https://swagger.io/docs/open-source-tools/swagger-ui/usage/configuration/).
      docExpansion: "none",
      defaultModelsExpandDepth: 0,
      validatorUrl: null,
      presets: [SwaggerUIBundle.presets.apis, SwaggerUIStandalonePreset],
      layout: "StandaloneLayout",
      onComplete: () => { if (initialFocus) doFocus(initialFocus); },
    });
  </script>
</body>
</html>`;
}
