import { deref, operationOf, serversOf } from "../spec/model";
import { isAbsoluteUrl, resolveBaseUrl } from "../spec/servers";
import type { EndpointDetail, OpenApiSpec, SecurityScheme } from "../types";
import { exampleOf } from "./example";
import { isFile, kindOf, objectFields, requestBodyOf, shapeOf } from "./requestBody";

// One shell word: a single quote closes the string, adds an escaped quote and opens it again.
const quote = (s: string) => `'${s.replace(/'/g, "'\\''")}'`;

// The schemes to authorize with: the operation's `security`, or else the spec's. One entry of the list is
// enough, so the first that names a scheme is used. Without any `security`: the first scheme defined.
function authSchemes(spec: OpenApiSpec, detail: EndpointDetail): SecurityScheme[] {
  const defined = spec.components?.securitySchemes || spec.securityDefinitions || {};
  const security = [operationOf(spec, detail)?.security, spec.security].find(Array.isArray);
  const names = security
    ? Object.keys(security.find((s) => s && Object.keys(s).length) || {})
    : Object.keys(defined).slice(0, 1);
  return names.map((n) => deref(spec, defined[n] || {}));
}

export function genCurl(spec: OpenApiSpec, detail: EndpointDetail, baseUrl: string): string {
  const server = resolveBaseUrl(serversOf(spec, detail), baseUrl);
  // Relative (a local spec file): the server is not known.
  const origin = isAbsoluteUrl(server) ? server : `<server>${server.replace(/^(?=[^/])/, "/")}`;
  const rb = requestBodyOf(spec, detail);
  let path = detail.path;
  const query: string[] = [];
  const cookies: string[] = [];
  const headers = new Set<string>();
  const add = (where: string | undefined, name: string) => {
    if (where === "query") query.push(`${name}=<${name}>`);
    if (where === "header") headers.add(`${name}: <${name}>`);
    if (where === "cookie") cookies.push(`${name}=<${name}>`);
  };
  for (const p of detail.parameters) {
    if (p.in === "path") path = path.split(`{${p.name}}`).join(`<${p.name}>`);
    // The body brings its own.
    else if (!(rb && p.in === "header" && /^content-type$/i.test(p.name))) add(p.in, p.name);
  }
  const args: string[] = [];
  for (const s of authSchemes(spec, detail)) {
    const scheme = s.type === "http" ? s.scheme || "" : "";
    if (s.type === "apiKey") add(s.in, s.name || "");
    // Swagger 2 "basic"; OpenAPI 3 "http" with the scheme "basic"
    else if (s.type === "basic" || /^basic$/i.test(scheme)) args.push(`-u ${quote("<username>:<password>")}`);
    else if (/^digest$/i.test(scheme)) args.push(`--digest -u ${quote("<username>:<password>")}`);
    else if (s.type === "mutualTLS") args.push(`--cert ${quote("<client certificate>")}`);
    else if (scheme && !/^bearer$/i.test(scheme)) headers.add(`Authorization: ${scheme} <credentials>`);
    else headers.add("Authorization: Bearer <token>");
  }
  args.unshift(...[...headers].map((h) => `-H ${quote(h)}`));
  if (cookies.length) args.push(`-b ${quote(cookies.join("; "))}`);

  if (rb) {
    const kind = kindOf(spec, rb);
    const props = Object.entries(objectFields(spec, rb.schema).properties);
    if (kind === "multipart") {
      // curl builds the multipart body and its boundary itself. -F gives "@", "<" and ";" in a value a meaning
      // ("@" uploads a file), --form-string does not. The first "=" ends the name: one in the name of a file
      // field is encoded, or the rest of the name could make curl upload another file.
      for (const [k, v] of props) {
        if (isFile(v) || (shapeOf(spec, v) === "array" && isFile(deref(spec, v).items || {})))
          args.push(`-F ${quote(`${k.replace(/=/g, "%3D")}=@<${k}>`)}`);
        else args.push(`--form-string ${quote(`${k}=<${k}>`)}`);
      }
    } else if (kind === "form") {
      for (const [k] of props) args.push(`--data-urlencode ${quote(`${k}=<${k}>`)}`);
    } else {
      args.push(`-H ${quote(`Content-Type: ${rb.contentType}`)}`);
      const example = rb.example !== undefined ? rb.example : exampleOf(spec, rb.schema);
      if (kind === "file") args.push(`--data-binary ${quote("@<file>")}`);
      // --data-raw: a text that starts with "@" is not a file name.
      else if (kind === "text")
        args.push(`--data-raw ${quote(typeof example === "string" ? example : "<body>")}`);
      else args.push(`-d ${quote(JSON.stringify(example, null, 2))}`);
    }
  }
  const url = `${origin}${path}${query.length ? `?${query.join("&")}` : ""}`;
  // With -X HEAD curl waits for a body that never comes.
  const method = detail.method === "HEAD" ? "-I" : `-X ${detail.method}`;
  return [`curl ${method} ${quote(url)}`, ...args].join(" \\\n  ");
}
