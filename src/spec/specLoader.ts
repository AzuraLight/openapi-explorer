// Even given a UI page (HTML) URL, it auto-discovers the actual spec (JSON),
// including springdoc's grouped specs (swagger-config `urls`).
// Takes an injected fetcher to decouple from vscode/network → unit testable.
import { isFileUrl, originOf } from "../apis/url";
import { t } from "../l10n";
import type { Fetcher, OpenApiSpec, Schema } from "../types";

interface SpecGroup {
  name: string;
  url: string; // absolute
}

const isPetstore = (u: string): boolean => /petstore\.swagger\.io/.test(u);
const looksLikeSpec = (obj: any): boolean =>
  !!obj && typeof obj === "object" && !Array.isArray(obj) && !!(obj.openapi || obj.swagger || obj.paths);

// JSON only (any content type).
function tryParse(body: string): OpenApiSpec | null {
  // trimStart also drops a UTF-8 BOM (U+FEFF), which JSON.parse would otherwise reject.
  const trimmed = body.trimStart();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return null;
  try {
    const obj = JSON.parse(trimmed);
    return looksLikeSpec(obj) ? (obj as OpenApiSpec) : null;
  } catch {
    return null;
  }
}

// YAML specs are not read (dropped in 1.3.0: the YAML parser could stall the extension on crafted
// input). A YAML response is recognized so the error can say so instead of "not found".
function isYamlResponse(url: string, r: { contentType: string; body: string }): boolean {
  if (/yaml/i.test(r.contentType)) return true;
  if (/\.ya?ml$/i.test(urlPath(url))) return true;
  // [^\S\n]*, not \s*: only one place for the line break, so many blank lines do not take quadratic time.
  return /^(---[^\S\n]*\n\s*)?(openapi|swagger)\s*:/.test(r.body.trimStart());
}
const urlPath = (u: string) => {
  try {
    return new URL(u).pathname;
  } catch {
    return u;
  }
};
const triedLine = (tried: string[]) => `\n${t("Tried: {0}", tried.join(", "))}`;
const yamlError = (url: string, tried: string[]) =>
  new Error(
    t(
      "YAML specs are not supported (since 1.3.0). Use the spec's JSON URL instead — e.g. springdoc {0}, NestJS {1}: {2}",
      "/v3/api-docs",
      "/{path}-json",
      url
    ) + triedLine(tried)
  );

export class LoginRequiredError extends Error {
  constructor(status: number, tried: string[]) {
    super(
      t(
        "Login required (HTTP {0}). Add a Bearer token or username & password in the API's settings (right-click the API → API Settings).",
        status
      ) + triedLine(tried)
    );
  }
}

// Where the spec of a page may live: the page's directory, then the origin. springdoc serves both its UI
// (/swagger-ui/…) and its docs below the service's context path, so a page at /svc-a/swagger-ui/index.html
// has its docs at /svc-a/v3/api-docs. The directories in between belong to neither: a gateway's own spec is
// another API's, and each one would take six more requests.
function basesOf(inputUrl: string): string[] {
  let u: URL;
  try {
    u = new URL(inputUrl);
  } catch {
    return [];
  }
  const dirs = u.pathname.split("/").slice(1, -1);
  const ui = dirs.findIndex((d) => d === "swagger-ui" || d === "webjars");
  if (ui >= 0) dirs.length = ui;
  return dirs.length ? [`${u.origin}/${dirs.join("/")}`, u.origin] : [u.origin];
}

// Well-known spec URLs: those derived from the page's own path, then those below `base`.
export function candidateUrls(inputUrl: string, base: string): string[] {
  const cands = [inputUrl];
  let u: URL;
  try {
    u = new URL(inputUrl);
  } catch {
    return cands;
  }
  const path = u.pathname.replace(/\/$/, "");
  const origin = u.origin;
  if (path && !/\.ya?ml$/i.test(path)) {
    // NestJS serves /{path}-json — https://docs.nestjs.com/openapi/introduction
    cands.push(`${origin}${path}-json`, `${origin}${path}.json`, `${origin}${path}/swagger.json`);
  }
  cands.push(
    `${base}/v3/api-docs`,
    `${base}/v2/api-docs`,
    `${base}/swagger.json`,
    `${base}/openapi.json`,
    `${base}/api-docs-json`
  );
  return [...new Set(cands)].filter((c) => !isPetstore(c));
}

function absoluteUrl(url: string, baseUrl: string): string | null {
  try {
    return new URL(url, baseUrl).href;
  } catch {
    return null;
  }
}

function extractSpecUrlFromHtml(html: string, baseUrl: string): string[] {
  const urls: string[] = [];
  const re = /url\s*:\s*["']([^"']+)["']/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    if (!isPetstore(m[1])) urls.push(m[1]);
  }
  return urls.map((x) => absoluteUrl(x, baseUrl)).filter((x): x is string => x !== null);
}

// Swagger UI's index.html keeps its settings in swagger-initializer.js
// (https://github.com/swagger-api/swagger-ui/blob/v5.32.6/dist/index.html).
function initializerUrl(html: string, pageUrl: string): string | null {
  for (const [, src] of html.matchAll(/\ssrc\s*=\s*["']([^"']*)["']/gi)) {
    if (/swagger-initializer\.js/i.test(src)) return absoluteUrl(src, pageUrl);
  }
  return null;
}

// springdoc writes `"configUrl" : "/svc-a/v3/api-docs/swagger-config"` into those settings.
function configUrlIn(settings: string, pageUrl: string): string | null {
  const m = /\bconfigUrl["']?\s*:\s*["']([^"']+)["']/.exec(settings);
  return m && absoluteUrl(m[1], pageUrl);
}

function configUrlInQuery(pageUrl: string): string | null {
  try {
    const url = new URL(pageUrl).searchParams.get("configUrl");
    return url && absoluteUrl(url, pageUrl);
  } catch {
    return null;
  }
}

export interface ResolveResult {
  specUrl: string;
  spec: OpenApiSpec;
  // springdoc groups (swagger-config `urls`); `spec` is the primary group's spec.
  groups?: SpecGroup[];
}

interface SwaggerConfig {
  groups?: SpecGroup[];
  primary?: string; // absolute URL of the spec to load first
}

// `urls` (groups) wins over `url` (springdoc: "url ... will be ignored if urls is used").
function readSwaggerConfig(body: string, configUrl: string): SwaggerConfig | null {
  let cfg: any;
  try {
    cfg = JSON.parse(body.trimStart());
  } catch {
    return null;
  }
  if (!cfg || typeof cfg !== "object") return null;
  const abs = (u: unknown) => (typeof u === "string" && u ? absoluteUrl(u, configUrl) : null);
  if (Array.isArray(cfg.urls)) {
    const groups = cfg.urls
      .map((g: any) => ({ name: String(g?.name ?? g?.url ?? ""), url: abs(g?.url) }))
      .filter((g: { url: string | null }) => g.url) as SpecGroup[];
    if (groups.length) {
      const primary = groups.find((g) => g.name === cfg.urlsPrimaryName) ?? groups[0];
      return { groups, primary: primary.url };
    }
  }
  const single = abs(cfg.url);
  return single ? { primary: single } : null;
}

// isSpec: the URL is known to be a spec's (a group of a swagger-config), so nothing else is looked for.
export async function resolveSpec(
  inputUrl: string,
  { fetcher, isSpec }: { fetcher: Fetcher; isSpec?: boolean }
): Promise<ResolveResult> {
  if (!inputUrl) throw new Error(t("Swagger URL is empty."));

  // A local file is the spec itself: no UI-page or well-known-path discovery.
  if (isFileUrl(inputUrl)) {
    const r = await fetcher(inputUrl);
    const tried1 = [`${inputUrl} → ${r.status}`];
    if (!r.ok) {
      const why = r.status === 404 ? t("not found") : r.status === 403 ? t("permission denied") : r.body; // the system's error code (fileFetcher.ts)
      throw new Error(t("Cannot read {0} ({1}).", inputUrl, why));
    }
    const parsed = tryParse(r.body);
    if (parsed) return { specUrl: inputUrl, spec: parsed };
    if (isYamlResponse(inputUrl, r)) throw yamlError(inputUrl, tried1);
    throw new Error(t("Not an OpenAPI/Swagger JSON document: {0}", inputUrl));
  }

  const tried: string[] = [];
  let authStatus = 0; // detect 401/403 → signals login required
  let serverError = false;
  const seen = new Set<string>();
  const get = async (url: string) => {
    seen.add(url);
    const r = await fetcher(url);
    tried.push(`${url} → ${r.status}`);
    if ((r.status === 401 || r.status === 403) && !authStatus) authStatus = r.status;
    if (r.status >= 500) serverError = true;
    return r;
  };
  // The page (or its service's swagger-config) says where its spec is.
  let named = false;

  const fromConfig = async (cfgUrl: string): Promise<ResolveResult | null> => {
    const r = await get(cfgUrl);
    const cfg = r.ok ? readSwaggerConfig(r.body, cfgUrl) : null;
    if (!cfg?.primary) return null;
    named = true;
    // The primary group first; if it is YAML, the next JSON group stands in so the others stay usable.
    const order = [cfg.primary, ...(cfg.groups || []).map((g) => g.url).filter((u) => u !== cfg.primary)];
    let yamlUrl = "";
    for (const url of order) {
      const s = await get(url);
      const p = s.ok ? tryParse(s.body) : null;
      if (p) return { specUrl: url, spec: p, groups: cfg.groups };
      if (s.ok && isYamlResponse(url, s)) {
        if (!yamlUrl) yamlUrl = url;
        continue;
      }
      break; // not YAML: the primary simply failed — fall through to the well-known paths
    }
    if (yamlUrl) throw yamlError(yamlUrl, tried);
    return null;
  };

  // 1) The URL itself is a spec → use it as is (no group discovery).
  const first = await get(inputUrl);
  const pageUrl = first.url ?? inputUrl;
  // The URL itself needs a login: say so rather than falling back to some other spec on the host.
  if (first.status === 401 || first.status === 403) throw new LoginRequiredError(first.status, tried);
  if (first.ok) {
    const parsed = tryParse(first.body);
    if (parsed) return { specUrl: inputUrl, spec: parsed };
    // The URL is a YAML spec: say so — never fall back to some other spec on the host.
    if (isYamlResponse(inputUrl, first)) throw yamlError(inputUrl, tried);
    // 2) A Swagger UI page that names its swagger-config or spec URL, inline or in swagger-initializer.js.
    if (!isSpec && (/text\/html/.test(first.contentType) || first.body.includes("swagger-ui"))) {
      let settings = first.body;
      const initializer = initializerUrl(first.body, pageUrl);
      if (initializer) {
        const r = await get(initializer);
        if (r.ok) settings += `\n${r.body}`;
      }
      // ?configUrl= in the page's address comes before the page's own setting, as in Swagger UI.
      for (const cfgUrl of [configUrlInQuery(pageUrl), configUrlIn(settings, pageUrl)]) {
        if (!cfgUrl || seen.has(cfgUrl)) continue;
        named = true;
        const res = await fromConfig(cfgUrl);
        if (res) return res;
      }
      let yamlUrl = "";
      // Without Swagger UI's constructor, a `url: "…"` may belong to anything on the page.
      const configuresUi = settings.includes("SwaggerUIBundle");
      for (const su of extractSpecUrlFromHtml(settings, pageUrl)) {
        if (configuresUi) named = true;
        const r = await get(su);
        const p = r.ok ? tryParse(r.body) : null;
        if (p) return { specUrl: su, spec: p };
        if (r.ok && !yamlUrl && isYamlResponse(su, r)) yamlUrl = su;
      }
      if (yamlUrl) throw yamlError(yamlUrl, tried);
    }
  }

  if (isSpec) throw new Error(t("OpenAPI spec not found.") + triedLine(tried));

  // A redirect to another host (a login page) says nothing about where the spec is.
  const bases = basesOf(originOf(pageUrl) === originOf(inputUrl) ? pageUrl : inputUrl);
  const uiPageMissing = !first.ok && /\/(swagger-ui|webjars)\b/.test(urlPath(inputUrl));
  for (const [i, base] of bases.entries()) {
    // The page of a service below the origin named a spec that cannot be read, or the service is down, needs
    // a login or does not exist: what the origin itself serves is another API's spec.
    if (i > 0 && (named || serverError || authStatus || uiPageMissing)) break;
    // 3) springdoc swagger-config (default path: https://springdoc.org/properties.html) — checked before
    //    the plain candidates so groups are found even when a default /v3/api-docs also exists.
    const cfgUrl = `${base}/v3/api-docs/swagger-config`;
    if (!seen.has(cfgUrl)) {
      const res = await fromConfig(cfgUrl);
      if (res) return res;
    }
    // 4) Well-known spec paths.
    for (const cand of candidateUrls(inputUrl, base)) {
      if (seen.has(cand)) continue;
      const r = await get(cand);
      const p = r.ok ? tryParse(r.body) : null;
      if (p) return { specUrl: cand, spec: p };
    }
  }
  if (authStatus) throw new LoginRequiredError(authStatus, tried);
  throw new Error(t("OpenAPI spec not found.") + triedLine(tried));
}

// The keys a $ref into the same document names: a JSON pointer (~1 is "/", ~0 is "~") in a URL fragment
// (percent-encoded). null for anything else.
export function refPath(ref: unknown): string[] | null {
  if (typeof ref !== "string" || !ref.startsWith("#/")) return null;
  let pointer = ref.slice(2);
  try {
    pointer = decodeURIComponent(pointer);
  } catch {
    /* not percent-encoded: as written */
  }
  return pointer.split("/").map((p) => p.replace(/~1/g, "/").replace(/~0/g, "~"));
}

export function resolveRef(spec: OpenApiSpec, ref: string): unknown {
  const path = refPath(ref);
  if (!path) return null;
  let cur: any = spec;
  for (const p of path) {
    if (cur == null) return null;
    cur = cur[p];
  }
  return cur ?? null;
}

export function getSchemas(spec: OpenApiSpec): Record<string, Schema> {
  return spec.components?.schemas || spec.definitions || {};
}
