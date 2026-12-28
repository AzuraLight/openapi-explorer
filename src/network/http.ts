// Network layer — supports corporate proxy / private CA / strictSSL / auth headers.
// Does not import the vscode module so it can be unit tested (options are injected by the caller).
import * as https from "node:https";
import * as http from "node:http";
import * as fs from "node:fs";
import * as tls from "node:tls";
import * as zlib from "node:zlib";
import { URL } from "node:url";
import { promisify } from "node:util";
import { HttpsProxyAgent } from "https-proxy-agent";
import { t } from "../l10n";
import type { Fetcher, HttpResponse } from "../types";

const gunzip = promisify(zlib.gunzip);
const inflate = promisify(zlib.inflate);
const inflateRaw = promisify(zlib.inflateRaw);
const brotliDecompress = promisify(zlib.brotliDecompress);

export interface HttpOptions {
  headers?: Record<string, string>;
  strictSSL?: boolean;
  caCertPath?: string;
  proxy?: string; // if empty, use environment variables (HTTPS_PROXY/HTTP_PROXY)
  noProxy?: string[]; // hosts that bypass the proxy; if empty, use the environment variable (NO_PROXY)
  unpatched?: boolean; // use Node's own request function instead of VS Code's (see requestFunction)
  systemCa?: boolean; // also trust the OS certificates, unless caCertPath is set
  timeoutMs?: number;
}

interface RequestInput {
  method: string;
  url: string;
  headers?: Record<string, string>;
  body?: string | Buffer; // Buffer for binary/multipart bodies (sent as-is)
}

interface RequestResult {
  url: string; // the one that answered: after redirects, the last
  status: number;
  contentType: string;
  headers: Record<string, string>;
  // utf8 decoding of bodyBytes (for text consumers such as the spec loader). Decoded on first read,
  // so binary consumers (Try it out) do not hold a second copy of a large response.
  readonly body: string;
  bodyBytes: Buffer; // raw response bytes (for binary-safe consumers such as Try it out)
}

const DEFAULT_TIMEOUT = 20_000;
const MAX_BODY_BYTES = 25 * 1024 * 1024; // response body limit (memory protection)

// Sensitive headers that must not be forwarded when redirecting to a different origin (same as the browser fetch standard).
const SENSITIVE_HEADERS = /^(authorization|cookie|proxy-authorization)$/i;

export function stripSensitiveHeaders(headers?: Record<string, string>): Record<string, string> | undefined {
  if (!headers) return headers;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    if (!SENSITIVE_HEADERS.test(k)) out[k] = v;
  }
  return out;
}

// Hosts that bypass the proxy (`noProxy`, or else NO_PROXY / no_proxy, comma-separated) — exact host,
// ".domain" or "domain" suffix, optional ":port", or "*" (curl / Node conventions).
function bypassesProxy(target: URL, noProxy: string[] = []): boolean {
  const list = (
    noProxy.length ? noProxy : (process.env.NO_PROXY || process.env.no_proxy || "").split(",")
  ).map((s) => s.trim().toLowerCase());
  const host = target.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const port = target.port || (target.protocol === "https:" ? "443" : "80");
  return list.some((entry) => {
    if (!entry) return false;
    if (entry === "*") return true;
    // No match: an IPv6 address without brackets, which has no port.
    const [, entryHost = entry, entryPort] = /^(\[[^\]]*\]|[^:]*)(?::(\d+))?$/.exec(entry) ?? [];
    const name = entryHost.replace(/^\*?\./, "").replace(/^\[|\]$/g, "");
    if (entryPort && entryPort !== port) return false;
    return host === name || host.endsWith("." + name);
  });
}

// The no-proxy list comes first, then the proxy setting, then HTTPS_PROXY / HTTP_PROXY — the order VS Code
// uses (https://github.com/microsoft/vscode-proxy-agent/blob/main/src/index.ts, useProxySettings).
export function resolveProxy(
  explicit: string | undefined,
  target: URL,
  noProxy?: string[]
): string | undefined {
  if (bypassesProxy(target, noProxy)) return undefined;
  if (explicit) return explicit;
  const env = process.env;
  if (target.protocol === "https:")
    return env.HTTPS_PROXY || env.https_proxy || env.HTTP_PROXY || env.http_proxy;
  return env.HTTP_PROXY || env.http_proxy;
}

// Node's `ca` option replaces the default trust store, so the private CA is added to Node's own
// root certificates (and NODE_EXTRA_CA_CERTS, which tls.rootCertificates does not include).
// The file is read once per path; clearHttpCaches() forgets it.
const caCache = new Map<string, string[]>();
export function caBundle(caCertPath?: string): string[] | undefined {
  if (!caCertPath) return undefined;
  let ca = caCache.get(caCertPath);
  if (!ca) {
    let pem: string;
    try {
      pem = fs.readFileSync(caCertPath, "utf8");
    } catch (e) {
      throw new Error(
        t(
          "Cannot read the CA certificate file (swaggerViewer.caCertPath): {0} — {1}",
          caCertPath,
          (e as Error).message
        )
      );
    }
    const extra = process.env.NODE_EXTRA_CA_CERTS;
    let extraPem: string[] = [];
    try {
      if (extra) extraPem = [fs.readFileSync(extra, "utf8")];
    } catch {
      /* Node ignores an unreadable NODE_EXTRA_CA_CERTS too */
    }
    ca = [...tls.rootCertificates, ...extraPem, pem];
    caCache.set(caCertPath, ca);
  }
  return ca;
}

// Node's default CAs plus those of the OS, which VS Code's request function would add by itself.
// undefined (= Node's defaults) before Node 22.15, which has no getCACertificates.
function systemCaBundle(): string[] | undefined {
  const { getCACertificates } = tls as { getCACertificates?: (type: "default" | "system") => string[] };
  return getCACertificates && [...getCACertificates("default"), ...getCACertificates("system")];
}

// VS Code replaces http(s).request for extensions. With http.proxySupport "override" (its default) the
// replacement ignores the request's agent, and so swaggerViewer.proxy. Since 1.96 it keeps the original
// functions in __vscodeOriginal
// (https://github.com/microsoft/vscode/blob/1.151.1/src/vs/workbench/api/node/proxyResolver.ts).
function requestFunction(isHttps: boolean, unpatched?: boolean): typeof https.request {
  const lib = (isHttps ? https : http) as typeof https & { __vscodeOriginal?: typeof https };
  return ((unpatched && lib.__vscodeOriginal) || lib).request;
}

const tlsOptions = (opts: HttpOptions) => ({
  ca: caBundle(opts.caCertPath) ?? (opts.systemCa ? systemCaBundle() : undefined),
  rejectUnauthorized: opts.strictSSL !== false,
});

// One keep-alive agent per TLS/proxy setting, so repeated requests (spec discovery, Try it out)
// reuse connections instead of a new TLS handshake each time.
const agentCache = new Map<string, http.Agent>();
export function agentFor(opts: HttpOptions, target: URL): http.Agent | undefined {
  const proxy = resolveProxy(opts.proxy, target, opts.noProxy);
  const isHttps = target.protocol === "https:";
  if (!proxy && !isHttps) return undefined; // Node's global http agent already keeps connections alive
  const key = JSON.stringify([proxy || "", opts.caCertPath || "", opts.strictSSL !== false, !!opts.systemCa]);
  let agent = agentCache.get(key);
  if (!agent) {
    agent = proxy
      ? new HttpsProxyAgent(proxy, { ...tlsOptions(opts), keepAlive: true })
      : new https.Agent({ keepAlive: true });
    agentCache.set(key, agent);
  }
  return agent;
}

// Settings changed or Refresh: re-read CA files and rebuild agents on next use.
export function clearHttpCaches(): void {
  for (const a of agentCache.values()) a.destroy();
  agentCache.clear();
  caCache.clear();
}

const tooLarge = (url: string) => new Error(t("Response too large (>{0} bytes): {1}", MAX_BODY_BYTES, url));

const MAX_CODINGS = 5; // same limit as Node's fetch

function decoderOf(coding: string, bytes: Buffer) {
  if (coding === "br") return brotliDecompress;
  if (coding !== "deflate") return gunzip;
  // Some servers send deflate without its zlib header, whose first byte has 8 in the low 4 bits.
  return (bytes[0] & 0x0f) === 8 ? inflate : inflateRaw;
}

// Undo Content-Encoding the way Node's fetch does
// (https://github.com/nodejs/undici/blob/main/lib/web/fetch/index.js): the codings are listed in the
// order they were applied, so the last one is undone first. With a coding not handled here, the body is
// left as received. The size limit also applies to the decompressed body.
async function decodeBody(received: Buffer, encoding: string | undefined, url: string): Promise<Buffer> {
  if (!encoding || !received.length) return received;
  const codings = encoding.split(",").map((c) => c.trim().toLowerCase());
  if (codings.length > MAX_CODINGS)
    throw new Error(t("Too many content codings ({0}): {1}", codings.length, url));
  if (!codings.every((c) => /^(gzip|x-gzip|deflate|br)$/.test(c))) return received;
  let bytes = received;
  for (const coding of codings.reverse()) {
    try {
      bytes = await decoderOf(coding, bytes)(bytes, { maxOutputLength: MAX_BODY_BYTES });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ERR_BUFFER_TOO_LARGE") throw tooLarge(url);
      throw new Error(t("Cannot decode the {0} response ({1}): {2}", coding, (e as Error).message, url));
    }
  }
  return bytes;
}

// Arbitrary method/body request (executed via the extension = CORS bypass). Manually follows up to 5 redirects.
export function request(opts: HttpOptions, input: RequestInput, redirectsLeft = 5): Promise<RequestResult> {
  const timeout = opts.timeoutMs ?? DEFAULT_TIMEOUT;

  return new Promise<RequestResult>((resolve, reject) => {
    let target: URL;
    try {
      target = new URL(input.url);
    } catch {
      reject(new Error(t("Invalid URL: {0}", input.url)));
      return;
    }
    const isHttps = target.protocol === "https:";
    const send = requestFunction(isHttps, opts.unpatched);
    // The TLS options go on the request too: through a proxy, HttpsProxyAgent applies its own to the
    // connection to the proxy only, and the request's to the target.
    let connection: https.RequestOptions;
    try {
      connection = { agent: agentFor(opts, target), ...(isHttps ? tlsOptions(opts) : {}) };
    } catch (e) {
      reject(e);
      return;
    }

    const headers: Record<string, string> = {
      Accept: "application/json",
      "User-Agent": "swagger-viewer",
      ...(opts.headers || {}),
      ...(input.headers || {}),
    };
    const bodyBuf =
      input.body === undefined || input.body.length === 0
        ? undefined
        : Buffer.isBuffer(input.body)
          ? input.body
          : Buffer.from(input.body, "utf8");
    if (bodyBuf) headers["Content-Length"] = String(bodyBuf.length);

    const req = send(target, { method: input.method.toUpperCase(), ...connection, headers }, (res) => {
      const status = res.statusCode ?? 0;
      if (status >= 300 && status < 400 && res.headers.location && redirectsLeft > 0) {
        res.resume();
        // Fetch standard: a Location that is not a valid URL is a network error.
        let nextUrl: URL;
        try {
          nextUrl = new URL(res.headers.location, target);
        } catch {
          reject(new Error(t('Invalid redirect location "{0}": {1}', res.headers.location, input.url)));
          return;
        }
        // For cross-origin redirects, strip auth/cookie headers to prevent token leakage.
        const crossOrigin = nextUrl.origin !== target.origin;
        const nextOpts = crossOrigin ? { ...opts, headers: stripSensitiveHeaders(opts.headers) } : opts;
        let nextInput: RequestInput = crossOrigin
          ? { ...input, url: nextUrl.href, headers: stripSensitiveHeaders(input.headers) }
          : { ...input, url: nextUrl.href };
        // Fetch standard (HTTP-redirect fetch): 303 (except HEAD), and 301/302 after POST, continue
        // as GET without the body and its content headers. 307/308 keep method and body.
        const m = input.method.toUpperCase();
        if ((status === 303 && m !== "HEAD") || ((status === 301 || status === 302) && m === "POST")) {
          const h = { ...(nextInput.headers || {}) };
          for (const k of Object.keys(h)) {
            if (/^(content-type|content-length|content-encoding|content-language|content-location)$/i.test(k))
              delete h[k];
          }
          nextInput = { ...nextInput, method: "GET", body: undefined, headers: h };
        }
        request(nextOpts, nextInput, redirectsLeft - 1).then(resolve, reject);
        return;
      }
      const flatHeaders: Record<string, string> = {};
      for (const [k, v] of Object.entries(res.headers)) {
        if (v == null) continue;
        flatHeaders[k] = Array.isArray(v) ? v.join(", ") : String(v);
      }
      const chunks: Buffer[] = [];
      let received = 0;
      res.on("data", (c) => {
        received += c.length;
        if (received > MAX_BODY_BYTES) {
          req.destroy(tooLarge(input.url));
          return;
        }
        chunks.push(c);
      });
      // Once the response has started, a lost connection or req.destroy() is reported here, not on `req`
      // (https://nodejs.org/api/http.html#httprequesturl-options-callback).
      res.on("error", reject);
      res.on("end", () => {
        decodeBody(Buffer.concat(chunks), res.headers["content-encoding"], input.url).then((bodyBytes) => {
          let text: string | undefined;
          resolve({
            url: target.href,
            status,
            contentType: String(res.headers["content-type"] || ""),
            headers: flatHeaders,
            get body() {
              return (text ??= bodyBytes.toString("utf8"));
            },
            bodyBytes,
          });
        }, reject);
      });
    });
    req.setTimeout(timeout, () =>
      req.destroy(new Error(t("Request timed out ({0}ms): {1}", timeout, input.url)))
    );
    req.on("error", reject);
    if (bodyBuf) req.write(bodyBuf);
    req.end();
  });
}

// GET fetcher for the spec loader (a thin wrapper over request)
export function createHttpFetcher(opts: HttpOptions = {}): Fetcher {
  return async (rawUrl: string): Promise<HttpResponse> => {
    const r = await request(opts, { method: "GET", url: rawUrl });
    return {
      ok: r.status >= 200 && r.status < 300,
      status: r.status,
      contentType: r.contentType,
      body: r.body,
      url: r.url,
    };
  };
}
