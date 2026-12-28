import { deref, effectiveParameters, operationOf, serversOf } from "../spec/model";
import { resolveBaseUrl } from "../spec/servers";
import type { OpenApiSpec, Parameter, EndpointDetail, Schema } from "../types";
import { endpointComment, modelsFor, propKey, responseType, tsType } from "./genTypes";
import { typeNames, valueName, type TypeNames } from "./names";
import {
  blobFields,
  kindOf,
  objectFields,
  paramSchema,
  requestBodyOf,
  responseOf,
  shapeOf,
  type BodyKind,
} from "./requestBody";

// Text of the spec inside a template literal stays text.
const templateText = (s: string) => s.replace(/[\\`]|\$(?=\{)/g, "\\$&");

function fnName(spec: OpenApiSpec, detail: EndpointDetail): string {
  const op = operationOf(spec, detail);
  if (op?.operationId) return valueName(op.operationId);
  const segs = detail.path.replace(/[{}]/g, "").split("/").filter(Boolean);
  return valueName(`${detail.method.toLowerCase()} ${segs.join(" ")}`);
}

// A path value percent-encoded; an array is comma-separated (style "simple", the default for paths —
// https://spec.openapis.org/oas/v3.1.1.html#style-values).
function pathValue(spec: OpenApiSpec, arg: string, p: Parameter, names: TypeNames): string {
  const s = deref(spec, paramSchema(p));
  if (s.type === "array" && !s.nullable) {
    return `${arg}.map((v) => encodeURIComponent(String(v))).join(",")`;
  }
  const plain = /^(string|number|boolean)$/.test(tsType(s, names));
  return `encodeURIComponent(${plain ? arg : `String(${arg})`})`;
}

// One entry of the headers object. fetch takes strings only, and would send an unset value as "undefined" or
// "null".
function headerEntry(p: Parameter, names: TypeNames): string {
  const key = JSON.stringify(p.name);
  const value = `headers[${key}]`;
  const type = tsType(paramSchema(p), names);
  if (p.required && type === "string") return `${key}: ${value}`;
  if (p.required && /^(number|boolean)$/.test(type)) return `${key}: String(${value})`;
  return `...(${value} !== undefined && ${value} !== null ? { ${key}: String(${value}) } : {})`;
}

const member = (object: string, key: string) =>
  propKey(key) === key ? `${object}.${key}` : `${object}[${JSON.stringify(key)}]`;

// Swagger 2 `collectionFormat`; "multi" repeats the name.
const SEPARATORS: Record<string, string> = { csv: ",", ssv: " ", tsv: "\t", pipes: "|" };

// An array sent as one value.
const joined = (object: string, name: string, separator: string) =>
  `${propKey(name)}: ${member(object, name)}?.join(${JSON.stringify(separator)})`;

// What a query parameter becomes when it is not sent as name=value, or an array as one name=value per item
// (https://spec.openapis.org/oas/v3.1.1.html#style-values): entries that replace it in the query object.
function queryEntry(spec: OpenApiSpec, p: Parameter): string | null {
  const name = p.name || "";
  const key = propKey(name);
  const value = member("query", name);
  const mediaType = Object.keys(p.content || {})[0];
  if (mediaType) return /json/i.test(mediaType) ? `${key}: JSON.stringify(${value})` : null;
  const shape = shapeOf(spec, paramSchema(p));
  const style = p.style ?? "form";
  const separator = { spaceDelimited: " ", pipeDelimited: "|" }[style] ?? ",";
  const explode = p.explode ?? style === "form";
  if (shape === "array") {
    if (!spec.swagger) return explode ? null : joined("query", name, separator);
    const format = SEPARATORS[p.collectionFormat ?? "csv"];
    return format ? joined("query", name, format) : null;
  }
  if (shape !== "object") return null;
  if (style === "deepObject") {
    const field = `\`${templateText(name)}[\${k}]\``;
    return `${key}: undefined, ...Object.fromEntries(Object.entries(${value} ?? {}).map(([k, v]) => [${field}, v]))`;
  }
  if (explode) return `${key}: undefined, ...${value}`;
  const pairs = `Object.entries(${value}).filter(([, v]) => v !== undefined)`;
  return `${key}: ${value} && ${pairs}.flat().join(${JSON.stringify(separator)})`;
}

// Query string from the query object: unset values are left out, arrays repeat the key (form, explode).
function queryLines(entries: string[]): string {
  return `  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(${withEntries("query", entries)})) {
    if (v === undefined || v === null) continue;
    for (const x of Array.isArray(v) ? v : [v]) qs.append(k, String(x));
  }`;
}
const withEntries = (object: string, entries: string[]) =>
  entries.length ? `{ ...${object}, ${entries.join(", ")} }` : object;

// Cookie header from the cookies object: unset values are left out.
const COOKIE_LINES = `  // Browsers ignore a Cookie header set by a script and send their own cookies.
  const cookie = Object.entries(cookies)
    .filter(([, v]) => v !== undefined && v !== null)
    .map(([k, v]) => \`\${k}=\${encodeURIComponent(String(v))}\`)
    .join("; ");`;

// Form body from the body object: FormData (multipart, files as Blob) or URLSearchParams (urlencoded).
// An object is sent as JSON, its default content type (https://spec.openapis.org/oas/v3.1.1.html#encoding-object).
function formLines(spec: OpenApiSpec, schema: Schema | undefined, kind: BodyKind): string {
  const fields = Object.entries(objectFields(spec, schema).properties);
  const multipart = kind === "multipart";
  const holdsObject = fields.some(([, f]) => {
    const shape = shapeOf(spec, f);
    return shape === "object" || (shape === "array" && shapeOf(spec, deref(spec, f).items) !== "other");
  });
  let value = "String(x)";
  if (holdsObject) {
    const json = multipart
      ? `new Blob([JSON.stringify(x)], { type: "application/json" })`
      : "JSON.stringify(x)";
    value = `typeof x === "object" ? ${json} : ${value}`;
  }
  if (multipart) value = `x instanceof Blob ? x : ${value}`;
  // Swagger 2 only: OpenAPI 3 repeats the name of an array.
  const lists = fields.flatMap(([k, f]) => {
    const separator = "collectionFormat" in (f || {}) && SEPARATORS[String(f.collectionFormat ?? "csv")];
    return separator ? [joined("body", k, separator)] : [];
  });
  return `  const form = new ${multipart ? "FormData" : "URLSearchParams"}();
  for (const [k, v] of Object.entries(${lists.length ? withEntries("body", lists) : "body ?? {}"}) as [string, unknown][]) {
    if (v === undefined || v === null) continue;
    for (const x of Array.isArray(v) ? v : [v]) form.append(k, ${value});
  }`;
}

// The request body in the generated function: its argument's type, the lines that build a form from it, what
// is sent, and the Content-Type to set.
function bodyParts(spec: OpenApiSpec, detail: EndpointDetail, names: TypeNames) {
  const body = requestBodyOf(spec, detail);
  if (!body) return null;
  const kind = kindOf(spec, body);
  if (kind === "text" || kind === "file") {
    const type = kind === "text" ? "string" : "Blob";
    return { kind, type, schema: undefined, lines: "", contentType: body.contentType, isObject: false };
  }
  const schema = kind === "multipart" ? blobFields(spec, body.schema) : body.schema;
  let type = tsType(schema, names);
  let lines = "";
  if (kind !== "json") {
    // A form has fields, also when the spec does not say which.
    if (tsType(deref(spec, schema || {}), names) === "unknown") type = "Record<string, unknown>";
    lines = formLines(spec, body.schema, kind);
  }
  // multipart: fetch and axios set the type themselves, with its boundary.
  const contentType = kind === "multipart" ? "" : body.contentType;
  return { kind, type, schema, lines, contentType, isObject: shapeOf(spec, schema) !== "other" };
}

// Models, response type and parameter fragments for the function signature + URL/query/header/cookie/body
// construction
function clientParts(spec: OpenApiSpec, detail: EndpointDetail, baseUrl: string) {
  const op = operationOf(spec, detail);
  const names = typeNames(spec);
  const body = bodyParts(spec, detail, names);
  const params = op ? effectiveParameters(spec, detail.path, op) : [];
  const of = (where: string) => params.filter((p) => p.in === where);
  const pathParams = of("path");
  const queryParams = of("query");
  // The body brings its own Content-Type.
  const headerParams = of("header").filter((p) => !(body && /^content-type$/i.test(p.name || "")));
  const cookieParams = of("cookie");
  const sig: string[] = [];
  // The other names in the generated function, which a path argument must not have.
  const taken = ["res"];
  if (queryParams.length) taken.push("query", "qs");
  if (headerParams.length) taken.push("headers");
  if (cookieParams.length) taken.push("cookies", "cookie");
  if (body) taken.push("body", "form");
  let pathExpr = templateText(detail.path);
  for (const p of pathParams) {
    const arg = valueName(p.name || "", taken);
    taken.push(arg);
    sig.push(`${arg}: ${tsType(paramSchema(p), names)}`);
    pathExpr = pathExpr.split(templateText(`{${p.name}}`)).join(`\${${pathValue(spec, arg, p, names)}}`);
  }
  const objectArg = (name: string, list: Parameter[]) => {
    const fields = list.map(
      (p) => `${propKey(p.name || "")}${p.required ? "" : "?"}: ${tsType(paramSchema(p), names)}`
    );
    sig.push(`${name}: { ${fields.join("; ")} }`);
  };
  if (queryParams.length) objectArg("query", queryParams);
  if (headerParams.length) objectArg("headers", headerParams);
  if (cookieParams.length) objectArg("cookies", cookieParams);
  if (body) sig.push(`body: ${body.type}`);
  const response = responseOf(spec, detail);
  const type = responseType(response, names);
  const used = [...pathParams, ...queryParams, ...headerParams, ...cookieParams].map(paramSchema);
  const models = modelsFor(spec, [response.schema, ...used, body?.schema]);
  const headerEntries = headerParams.map((p) => headerEntry(p, names));
  const pre: string[] = [];
  if (cookieParams.length) {
    pre.push(COOKIE_LINES);
    headerEntries.push("...(cookie ? { Cookie: cookie } : {})");
  }
  const entries = queryParams.map((p) => queryEntry(spec, p)).filter((e): e is string => e !== null);
  return {
    head: models ? `${models}\n\n` : "",
    url: templateText(resolveBaseUrl(serversOf(spec, detail), baseUrl)) + pathExpr,
    sig: sig.join(", "),
    response,
    type,
    result: response.orEmpty ? `${type} | undefined` : type,
    query: queryParams.length ? queryLines(entries) : "",
    // Every value is sent as name=value.
    plainQuery: !entries.length && queryParams.every((p) => shapeOf(spec, paramSchema(p)) === "other"),
    headerEntries,
    body,
    pre,
  };
}

const lines = (list: string[]) => list.map((l) => `${l}\n`).join("");

export function genFetchClient(spec: OpenApiSpec, detail: EndpointDetail, baseUrl: string): string {
  const name = fnName(spec, detail);
  const p = clientParts(spec, detail, baseUrl);
  const { body, response } = p;
  const pre = [...p.pre];
  if (p.query) pre.push(p.query);
  const headers = [...p.headerEntries];
  const init = [`    method: "${detail.method}"`];
  let bodyExpr = "";
  if (body && detail.method === "GET") {
    // https://fetch.spec.whatwg.org/#dom-request: a body with GET or HEAD is a TypeError.
    pre.push("  // Not sent: fetch refuses a body with GET.\n  void body;");
  } else if (body) {
    if (body.contentType) headers.unshift(`"Content-Type": ${JSON.stringify(body.contentType)}`);
    if (body.lines) pre.push(body.lines);
    bodyExpr = body.lines ? "form" : body.kind === "json" ? "JSON.stringify(body)" : "body";
  }
  if (headers.length) init.push(`    headers: { ${headers.join(", ")} }`);
  if (bodyExpr) init.push(`    body: ${bodyExpr}`);
  const post: string[] = [];
  if (response.orEmpty && response.read !== "none") post.push("  if (res.status === 204) return undefined;");
  if (response.read === "json") post.push(`  return res.json() as Promise<${p.type}>;`);
  else if (response.read !== "none") post.push(`  return res.${response.read}();`);
  return `${p.head}${endpointComment(detail)}
export async function ${name}(${p.sig}): Promise<${p.result}> {
${lines(pre)}  const res = await fetch(\`${p.url}${p.query ? "?${qs}" : ""}\`, {
${init.join(",\n")},
  });
  if (!res.ok) throw new Error(\`${name} failed: \${res.status}\`);
${lines(post)}}`;
}

export function genAxiosClient(spec: OpenApiSpec, detail: EndpointDetail, baseUrl: string): string {
  const name = fnName(spec, detail);
  const p = clientParts(spec, detail, baseUrl);
  const { body, response } = p;
  const pre = [...p.pre];
  const cfg: string[] = [];
  // axios leaves out undefined params, but writes arrays as name[]= and objects as name[key]=.
  if (p.query && !p.plainQuery) pre.push(p.query);
  if (p.query) cfg.push(`    params: ${p.plainQuery ? "query" : "qs"}`);
  const headers = [...p.headerEntries];
  const method = detail.method.toLowerCase();
  const withData = /^(post|put|patch)$/.test(method);
  const args = [`\`${p.url}\``];
  if (body) {
    let data = "body";
    if (body.lines) {
      pre.push(body.lines);
      data = "form";
    } else if (body.kind === "json" && !body.isObject) data = "JSON.stringify(body)";
    // axios sets the type for an object (application/json) and for a form, not for text.
    if (data !== "form" && (data !== "body" || body.contentType !== "application/json"))
      headers.unshift(`"Content-Type": ${JSON.stringify(body.contentType)}`);
    // axios.delete(url[, config]), and get/head/options: the body goes in the config.
    if (withData) args.push(data);
    else cfg.unshift(`    data: ${data}`);
  }
  if (headers.length) cfg.push(`    headers: { ${headers.join(", ")} }`);
  // Without it, text that looks like JSON is parsed.
  if (/^(text|blob)$/.test(response.read)) cfg.push(`    responseType: "${response.read}"`);
  if (!body && cfg.length && withData) args.push("undefined");
  if (cfg.length) args.push(`{\n${cfg.join(",\n")},\n  }`);
  const data = response.orEmpty ? "res.status === 204 ? undefined : res.data" : "res.data";
  return `${p.head}import axios from "axios";

${endpointComment(detail)}
export async function ${name}(${p.sig}): Promise<${p.result}> {
${lines(pre)}  const res = await axios.${method}<${p.type}>(${args.join(", ")});
  return ${data};
}`;
}
