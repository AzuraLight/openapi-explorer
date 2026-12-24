// ---- Client function generation (fetch / axios) ----
import { effectiveParameters, operationOf, successResponseSchema } from "../spec/model";
import { resolveBaseUrl } from "../spec/servers";
import type { OpenApiSpec, Parameter, EndpointDetail } from "../types";
import { modelsFor, propKey, tsType } from "./genTypes";
import { blobFields, bodyKind, paramSchema, requestBodyOf, type BodyKind } from "./requestBody";

function camelize(s: string): string {
  const cleaned = s.replace(/[^A-Za-z0-9]+/g, " ").trim();
  const parts = cleaned.split(/\s+/).filter(Boolean);
  return parts
    .map((p, i) =>
      i === 0 ? p.charAt(0).toLowerCase() + p.slice(1) : p.charAt(0).toUpperCase() + p.slice(1)
    )
    .join("");
}

// A valid identifier: camelCase, with "_" in front when it would start with a digit (or be empty).
function ident(s: string): string {
  const c = camelize(s);
  return /^[A-Za-z_$]/.test(c) ? c : `_${c}`;
}

function fnName(spec: OpenApiSpec, detail: EndpointDetail): string {
  const op = operationOf(spec, detail);
  if (op?.operationId) return ident(op.operationId);
  const segs = detail.path.replace(/[{}]/g, "").split("/").filter(Boolean);
  return ident(`${detail.method.toLowerCase()} ${segs.join(" ")}`);
}

function responseModelsAndType(spec: OpenApiSpec, detail: EndpointDetail): { models: string; type: string } {
  const schema = successResponseSchema(spec, operationOf(spec, detail));
  if (!schema) return { models: "", type: "void" };
  return { models: modelsFor(spec, schema), type: tsType(schema) };
}

// Parameter fragments for the function signature + URL/query/header/body construction
function clientParts(spec: OpenApiSpec, detail: EndpointDetail) {
  const op = operationOf(spec, detail);
  const params = op ? effectiveParameters(spec, detail.path, op) : [];
  const of = (where: string) => params.filter((p) => p.in === where);
  const pathParams = of("path");
  const queryParams = of("query");
  const headerParams = of("header");
  const sig: string[] = [];
  for (const p of pathParams) sig.push(`${ident(p.name || "")}: ${tsType(paramSchema(p))}`);
  const objectArg = (name: string, list: Parameter[]) => {
    const fields = list.map(
      (p) => `${propKey(p.name || "")}${p.required ? "" : "?"}: ${tsType(paramSchema(p))}`
    );
    sig.push(`${name}: { ${fields.join("; ")} }`);
  };
  if (queryParams.length) objectArg("query", queryParams);
  if (headerParams.length) objectArg("headers", headerParams);
  const body = requestBodyOf(spec, detail);
  if (body) {
    const bodySchema =
      bodyKind(body.contentType) === "multipart" ? blobFields(spec, body.schema) : body.schema;
    sig.push(`body: ${tsType(bodySchema)}`);
  }
  let pathExpr = detail.path;
  for (const p of pathParams) pathExpr = pathExpr.split(`{${p.name}}`).join(`\${${ident(p.name || "")}}`);
  const headerEntries = headerParams.map(
    (p) => `${JSON.stringify(p.name)}: headers[${JSON.stringify(p.name)}]`
  );
  return { sig: sig.join(", "), pathExpr, hasQuery: queryParams.length > 0, headerEntries, body };
}

// Query string from the query object: unset values are left out, arrays repeat the key (form, explode).
const QS_LINES = `  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined || v === null) continue;
    for (const x of Array.isArray(v) ? v : [v]) qs.append(k, String(x));
  }`;

// Form body from the body object: FormData (multipart, files as Blob) or URLSearchParams (urlencoded).
function formLines(kind: BodyKind): string {
  const value = kind === "multipart" ? "x instanceof Blob ? x : String(x)" : "String(x)";
  return `  const form = new ${kind === "multipart" ? "FormData" : "URLSearchParams"}();
  for (const [k, v] of Object.entries(body)) {
    if (v === undefined || v === null) continue;
    for (const x of Array.isArray(v) ? v : [v]) form.append(k, ${value});
  }`;
}

export function genFetchClient(spec: OpenApiSpec, detail: EndpointDetail, baseUrl: string): string {
  const origin = resolveBaseUrl(spec, baseUrl);
  const name = fnName(spec, detail);
  const { models, type } = responseModelsAndType(spec, detail);
  const { sig, pathExpr, hasQuery, headerEntries, body } = clientParts(spec, detail);
  const pre: string[] = [];
  if (hasQuery) pre.push(QS_LINES);
  const reqHeaders = [...headerEntries];
  let bodyExpr = "";
  if (body) {
    const kind = bodyKind(body.contentType);
    if (kind === "json") {
      reqHeaders.unshift(`"Content-Type": ${JSON.stringify(body.contentType || "application/json")}`);
      bodyExpr = "JSON.stringify(body)";
    } else {
      // multipart: no Content-Type — fetch sets multipart/form-data with its boundary.
      pre.push(formLines(kind));
      if (kind === "form") reqHeaders.unshift(`"Content-Type": "application/x-www-form-urlencoded"`);
      bodyExpr = "form";
    }
  }
  const urlExpr = hasQuery ? `\`${origin}${pathExpr}?\${qs}\`` : `\`${origin}${pathExpr}\``;
  const init = [`    method: "${detail.method}"`];
  if (reqHeaders.length) init.push(`    headers: { ${reqHeaders.join(", ")} }`);
  if (bodyExpr) init.push(`    body: ${bodyExpr}`);
  // void (e.g. 204): no body to parse.
  const ret = type === "void" ? "" : `\n  return res.json() as Promise<${type}>;`;
  const head = models ? `${models}\n\n` : "";
  return `${head}// ${detail.method} ${detail.path}${detail.summary ? `  —  ${detail.summary}` : ""}
export async function ${name}(${sig}): Promise<${type}> {
${pre.length ? pre.join("\n") + "\n" : ""}  const res = await fetch(${urlExpr}, {
${init.join(",\n")},
  });
  if (!res.ok) throw new Error(\`${name} failed: \${res.status}\`);${ret}
}`;
}

export function genAxiosClient(spec: OpenApiSpec, detail: EndpointDetail, baseUrl: string): string {
  const origin = resolveBaseUrl(spec, baseUrl);
  const name = fnName(spec, detail);
  const { models, type } = responseModelsAndType(spec, detail);
  const { sig, pathExpr, hasQuery, headerEntries, body } = clientParts(spec, detail);
  const pre: string[] = [];
  const cfg: string[] = [];
  if (hasQuery) cfg.push(`    params: query`); // axios leaves out undefined params
  if (headerEntries.length) cfg.push(`    headers: { ${headerEntries.join(", ")} }`);
  const method = detail.method.toLowerCase();
  const withData = /^(post|put|patch)$/.test(method);
  const args = [`\`${origin}${pathExpr}\``];
  if (body) {
    const kind = bodyKind(body.contentType);
    if (kind === "json") args.push("body");
    else {
      pre.push(formLines(kind));
      args.push("form");
    }
  } else if (cfg.length && withData) {
    args.push("undefined");
  }
  if (cfg.length) args.push(`{\n${cfg.join(",\n")},\n  }`);
  const head = models ? `${models}\n\n` : "";
  return `${head}import axios from "axios";

// ${detail.method} ${detail.path}${detail.summary ? `  —  ${detail.summary}` : ""}
export async function ${name}(${sig}): Promise<${type}> {
${pre.length ? pre.join("\n") + "\n" : ""}  const res = await axios.${method}<${type}>(${args.join(", ")});
  return res.data;
}`;
}
