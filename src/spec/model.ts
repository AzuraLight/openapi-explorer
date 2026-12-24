// Spec → structuring
import { resolveRef, getSchemas } from "./specLoader";
import type {
  OpenApiSpec,
  Schema,
  Operation,
  Parameter,
  ResponseObject,
  EndpointSummary,
  EndpointDetail,
  ModelDetail,
} from "../types";

const HTTP_METHODS = ["get", "post", "put", "patch", "delete", "head", "options"];

export function refName(ref: string | undefined): string | null {
  return typeof ref === "string" ? (ref.split("/").pop() ?? null) : null;
}

// Short type notation (refs show only the model name, inline objects are expanded shallowly)
export function shortType(schema?: Schema): string {
  if (!schema) return "any";
  if (schema.$ref) return refName(schema.$ref) ?? "any";
  if (schema.allOf) return schema.allOf.map(shortType).join(" & ");
  if (schema.oneOf) return schema.oneOf.map(shortType).join(" | ");
  if (schema.anyOf) return schema.anyOf.map(shortType).join(" | ");
  if (schema.type === "array") return `${shortType(schema.items)}[]`;
  if (schema.enum) return schema.enum.map((e) => JSON.stringify(e)).join(" | ");
  if ((schema.type === "object" || !schema.type) && schema.properties) {
    const parts = Object.entries(schema.properties).map(([k, v]) => `${k}: ${shortType(v)}`);
    return `{ ${parts.join("; ")} }`;
  }
  return schema.type || "object";
}

export function listEndpoints(spec: OpenApiSpec): EndpointSummary[] {
  const out: EndpointSummary[] = [];
  for (const [path, methods] of Object.entries(spec.paths || {})) {
    for (const [method, op] of Object.entries(methods)) {
      if (!HTTP_METHODS.includes(method)) continue;
      const o = op as Operation;
      out.push({
        method: method.toUpperCase(),
        path,
        tag: (o.tags || [])[0] || "Other",
        summary: o.summary || "",
        operationId: o.operationId,
      });
    }
  }
  return out;
}

// Computed once per loaded spec object: expanding many tags must not regroup every endpoint each time.
const groupCache = new WeakMap<OpenApiSpec, Map<string, EndpointSummary[]>>();
export function groupByTag(spec: OpenApiSpec): Map<string, EndpointSummary[]> {
  const cached = groupCache.get(spec);
  if (cached) return cached;
  const groups = new Map<string, EndpointSummary[]>();
  for (const e of listEndpoints(spec)) {
    if (!groups.has(e.tag)) groups.set(e.tag, []);
    groups.get(e.tag)!.push(e);
  }
  groupCache.set(spec, groups);
  return groups;
}

// Resolve a Reference Object. Its own summary/description override the target's
// (OAS 3.1 Reference Object: "SHOULD override that of the referenced component").
export function deref<T extends object>(spec: OpenApiSpec, obj: T & { $ref?: string }): T {
  if (!obj || !obj.$ref) return obj;
  const target = resolveRef(spec, obj.$ref) as T | null;
  if (!target) return obj;
  const o = obj as { summary?: string; description?: string };
  return {
    ...target,
    ...(o.summary !== undefined ? { summary: o.summary } : {}),
    ...(o.description !== undefined ? { description: o.description } : {}),
  };
}

export function operationOf(spec: OpenApiSpec, detail: EndpointDetail): Operation | undefined {
  return spec.paths?.[detail.path]?.[detail.method.toLowerCase()] as Operation | undefined;
}

// Path-level parameters apply to every operation; an operation parameter with the same
// name + in overrides it (Swagger 2.0 / OAS #pathItemParameters).
export function effectiveParameters(spec: OpenApiSpec, path: string, op: Operation): Parameter[] {
  const merged = new Map<string, Parameter>();
  const pathLevel = (spec.paths?.[path]?.parameters as Parameter[] | undefined) || [];
  for (const raw of [...pathLevel, ...(op.parameters || [])]) {
    const p = deref(spec, raw);
    merged.set(`${p.in}:${p.name}`, p);
  }
  return [...merged.values()];
}

// Swagger 2 has no requestBody: `in: body` is the body; `in: formData` params form one
// (multipart if consumes says so or a param is a file, else urlencoded).
function swagger2RequestBody(
  spec: OpenApiSpec,
  op: Operation,
  params: Parameter[]
): EndpointDetail["requestBody"] {
  const consumes = op.consumes || spec.consumes || [];
  const body = params.find((p) => p.in === "body");
  if (body) {
    return {
      contentType: consumes[0] || "application/json",
      schema: shortType(body.schema),
      required: !!body.required,
    };
  }
  const form = params.filter((p) => p.in === "formData");
  if (!form.length) return null;
  const multipart = consumes.includes("multipart/form-data") || form.some((p) => p.type === "file");
  const properties: Record<string, Schema> = {};
  for (const p of form)
    properties[p.name || ""] = { type: p.type, format: p.format, items: p.items, enum: p.enum };
  return {
    contentType: multipart ? "multipart/form-data" : "application/x-www-form-urlencoded",
    schema: shortType({ type: "object", properties }),
    required: form.some((p) => p.required),
  };
}

// Response schema: OpenAPI 3 `content[mime].schema` (first media type), Swagger 2 `schema`.
function responseSchema(r: ResponseObject): Schema | undefined {
  if (r.schema) return r.schema;
  const content = r.content || {};
  const mime = Object.keys(content)[0];
  return mime ? content[mime]?.schema : undefined;
}

// Schema of the first 2xx response (used for the generated response type).
export function successResponseSchema(spec: OpenApiSpec, op: Operation | undefined): Schema | undefined {
  const ok = Object.entries(op?.responses || {}).find(([code]) => code.startsWith("2"));
  return ok ? responseSchema(deref(spec, ok[1] as ResponseObject)) : undefined;
}

export function endpointDetail(spec: OpenApiSpec, path: string, method: string): EndpointDetail | null {
  const op = spec.paths?.[path]?.[method.toLowerCase()] as Operation | undefined;
  if (!op) return null;
  const all = effectiveParameters(spec, path, op);
  const parameters = all
    .filter((p) => p.in !== "body" && p.in !== "formData")
    .map((p) => ({
      name: p.name || "",
      in: p.in || "",
      required: !!p.required,
      type: shortType(p.schema || (p as Schema)),
      description: p.description || "",
    }));
  let requestBody: EndpointDetail["requestBody"] = null;
  if (op.requestBody) {
    const rb = deref(spec, op.requestBody as typeof op.requestBody & { $ref?: string });
    const content = rb.content || {};
    const mime = Object.keys(content)[0];
    requestBody = {
      contentType: mime,
      schema: shortType(content[mime]?.schema),
      required: !!rb.required,
    };
  } else if (spec.swagger) {
    requestBody = swagger2RequestBody(spec, op, all);
  }
  const responses = Object.entries(op.responses || {}).map(([code, r]) => {
    const resp = deref(spec, r as ResponseObject);
    const schema = responseSchema(resp);
    return {
      status: code,
      description: resp.description || "",
      schema: schema ? shortType(schema) : "",
    };
  });
  return {
    method: method.toUpperCase(),
    path,
    tag: (op.tags || [])[0] || "",
    summary: op.summary || "",
    description: op.description || "",
    parameters,
    requestBody,
    responses,
  };
}

export function modelDetail(spec: OpenApiSpec, name: string): ModelDetail | null {
  const schema = getSchemas(spec)[name];
  if (!schema) return null;
  const props = schema.properties || {};
  const required = new Set(schema.required || []);
  const fields = Object.entries(props).map(([k, v]) => ({
    name: k,
    type: shortType(v),
    required: required.has(k),
    description: v.description || "",
    example: v.example,
  }));
  return { name, description: schema.description || "", fields };
}
