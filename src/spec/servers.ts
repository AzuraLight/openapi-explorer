// Base URL for API calls (code generation, Swagger UI "servers").
//  - OpenAPI 3: servers[0].url, variables replaced by their defaults, relative URLs resolved
//    against the spec URL — https://spec.openapis.org/oas/v3.1.0.html#relative-references-in-urls
//    and #server-variable-object
//  - Swagger 2: schemes[0]://host + basePath, host defaulting to the host serving the spec —
//    https://swagger.io/specification/v2/ (#swaggerHost, #swaggerBasePath, #swaggerSchemes)
//  - Neither: the spec URL's origin.
//  - A local file has no origin: a relative server URL (or none, which means "/") stays relative.
import { isFileUrl, originOf } from "../apis/url";
import type { OpenApiSpec, ServerObject } from "../types";

const stripTrailingSlash = (s: string) => s.replace(/\/+$/, "");

export const isAbsoluteUrl = (url: string): boolean => /^[a-z][a-z0-9+.-]*:/i.test(url);

// servers[] entry → absolute URL (or null if it cannot be resolved).
function absoluteServerUrl(server: ServerObject, specUrl: string): string | null {
  if (!server || typeof server.url !== "string") return null;
  const url = server.url.replace(/\{([^}]+)\}/g, (m, name) => {
    // A string by the specification, but written without quotes a port is a number.
    const d = server.variables?.[name]?.default;
    return /^(string|number|boolean)$/.test(typeof d) ? String(d) : m;
  });
  try {
    return stripTrailingSlash((isFileUrl(specUrl) ? new URL(url) : new URL(url, specUrl)).href);
  } catch {
    return isFileUrl(specUrl) ? stripTrailingSlash(url) : null;
  }
}

export function resolveBaseUrl(spec: OpenApiSpec, specUrl: string): string {
  const local = isFileUrl(specUrl);
  const fallback = local ? "" : (originOf(specUrl) ?? specUrl);
  if (spec.swagger) {
    let u: URL | null = null;
    try {
      if (!local) u = new URL(specUrl);
    } catch {
      /* keep null */
    }
    const scheme = (spec.schemes?.[0] || u?.protocol.replace(":", "") || "https").toLowerCase();
    const host = spec.host || u?.host;
    // "The value MUST start with a leading slash" (#swaggerBasePath), but some specs leave it out.
    const basePath = (spec.basePath || "").replace(/^(?=[^/])/, "/");
    if (!host) return local ? stripTrailingSlash(basePath) : fallback;
    return stripTrailingSlash(`${scheme}://${host}${basePath}`);
  }
  const { servers } = spec;
  if (Array.isArray(servers) && servers.length) {
    return absoluteServerUrl(servers[0], specUrl) ?? fallback;
  }
  return fallback;
}

// For Swagger UI: make a relative server URL absolute but keep `{variables}` so Swagger UI can
// still offer them. (Swagger UI receives the spec inline, so it has no document URL of its own.)
export function absoluteServerTemplate(url: string, specUrl: string): string | null {
  if (typeof url !== "string") return null;
  if (isAbsoluteUrl(url)) return url; // already absolute (may contain variables)
  const origin = originOf(specUrl);
  if (!origin) return null;
  if (url.startsWith("/")) return stripTrailingSlash(origin + url) || origin;
  if (/[{}]/.test(url)) return null; // path-relative template: cannot be resolved without mangling braces
  try {
    return stripTrailingSlash(new URL(url, specUrl).href);
  } catch {
    return null;
  }
}
