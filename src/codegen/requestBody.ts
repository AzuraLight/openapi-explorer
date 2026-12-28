// Request and response bodies of an operation, and the shape of their schemas, shared by the generators.
import { deref, effectiveParameters, operationOf, successResponse } from "../spec/model";
import type { OpenApiSpec, Schema, Parameter, EndpointDetail, MediaType } from "../types";
import { BLOB } from "./genTypes";

// Parameter schema (OAS 3 `schema` or `content`, Swagger 2 inline type/items/enum).
export function paramSchema(p: Parameter): Schema {
  const media = Object.values(p.content || {})[0];
  return p.schema || media?.schema || { type: p.type, format: p.format, items: p.items, enum: p.enum };
}

// JSON, or a media type that leaves it open.
const isJson = (contentType: string) => /^$|^\*\/\*|[/+]json\b/i.test(contentType);
const isBinaryType = (contentType: string) =>
  /^(image|audio|video)\/|^application\/(octet-stream|pdf|zip)\b/i.test(contentType);
const isTextType = (contentType: string) => /^text\/|[/+]xml\b/i.test(contentType);

export type BodyKind = "json" | "multipart" | "form" | "text" | "file";
function bodyKind(contentType: string, schema?: Schema): BodyKind {
  if (/multipart\/form-data/i.test(contentType)) return "multipart";
  if (/x-www-form-urlencoded/i.test(contentType)) return "form";
  if (isJson(contentType)) return "json";
  return isBinaryType(contentType) || (schema && isFile(schema)) ? "file" : "text";
}

interface RequestBody {
  schema: Schema | undefined;
  contentType: string;
  example?: unknown; // the media type's own example
}

// The example Swagger UI shows for a media type: the first of `examples`, or else `example`.
function mediaExample(spec: OpenApiSpec, media: MediaType | undefined): unknown {
  const first = Object.values(media?.examples || {})[0];
  return first ? deref(spec, first).value : media?.example;
}

// The first media type; but of one that the generated code can only pass on as text, and JSON: JSON.
function pickType(types: string[]): string | undefined {
  const first = types[0];
  if (first === undefined || !/^(text|file)$/.test(bodyKind(first))) return first;
  return types.find(isJson) ?? first;
}

// Request body: OAS 3 requestBody, Swagger 2 `in: body` / `in: formData`. A HEAD request has none.
export function requestBodyOf(spec: OpenApiSpec, detail: EndpointDetail): RequestBody | null {
  const op = operationOf(spec, detail);
  if (!op || detail.method === "HEAD") return null;
  if (op.requestBody) {
    const rb = deref(spec, op.requestBody as typeof op.requestBody & { $ref?: string });
    const content = rb.content || {};
    const mime = pickType(Object.keys(content));
    if (mime === undefined) return null;
    return { schema: content[mime]?.schema, contentType: mime, example: mediaExample(spec, content[mime]) };
  }
  if (!spec.swagger) return null;
  const params = effectiveParameters(spec, detail.path, op);
  const consumes = op.consumes || spec.consumes || [];
  const body = params.find((p) => p.in === "body");
  if (body) return { schema: body.schema, contentType: pickType(consumes) || "application/json" };
  const form = params.filter((p) => p.in === "formData");
  if (!form.length) return null;
  const properties: Record<string, Schema> = {};
  for (const p of form) {
    properties[p.name || ""] = p.type === "file" ? { type: "string", format: "binary" } : paramSchema(p);
    if (p.type === "array") properties[p.name || ""].collectionFormat = p.collectionFormat;
  }
  const required = form.filter((p) => p.required).map((p) => p.name || "");
  const multipart = consumes.includes("multipart/form-data") || form.some((p) => p.type === "file");
  return {
    schema: { type: "object", properties, required },
    contentType: multipart ? "multipart/form-data" : "application/x-www-form-urlencoded",
  };
}

export const kindOf = (spec: OpenApiSpec, body: RequestBody): BodyKind =>
  bodyKind(body.contentType, deref(spec, body.schema || {}));

// What a 2xx response holds, and how fetch reads it. orEmpty: the operation may also answer 204.
export interface ResponseBody {
  schema: Schema | undefined;
  read: "json" | "text" | "blob" | "none";
  orEmpty: boolean;
}
export function responseOf(spec: OpenApiSpec, detail: EndpointDetail): ResponseBody {
  const op = operationOf(spec, detail);
  const response = successResponse(spec, op);
  const none: ResponseBody = { schema: undefined, read: "none", orEmpty: false };
  if (!response || detail.method === "HEAD" || /^20[45]$/.test(response.code)) return none;
  const types = Object.keys(response.content);
  const contentType = types.find(isJson) ?? types[0] ?? "";
  const schema = response.content[contentType]?.schema;
  const target = deref(spec, schema || {});
  const orEmpty = "204" in (op?.responses || {});
  if (isBinaryType(contentType) || isFile(target) || target.type === "file")
    return { ...none, read: "blob", orEmpty };
  if (isTextType(contentType)) return { ...none, read: "text", orEmpty };
  if (!schema) return none;
  if (!isJson(contentType) && target.type === "string") return { ...none, read: "text", orEmpty };
  return { schema, read: "json", orEmpty };
}

// A string field that holds a file; Swagger UI 5.32.6 shows a file input for the same two formats.
export const isFile = (s: Schema): boolean => s?.format === "binary" || s?.format === "byte";

// Properties of an object schema, those of allOf included.
export function objectFields(
  spec: OpenApiSpec,
  schema: Schema | undefined,
  open: Schema[] = []
): { properties: Record<string, Schema>; required: string[] } {
  const s = deref(spec, schema || {});
  const out = { properties: {} as Record<string, Schema>, required: [] as string[] };
  if (schema && open.includes(schema)) return out; // a schema that contains itself
  const own = { properties: s.properties || {}, required: s.required || [] };
  const parts = (Array.isArray(s.allOf) ? s.allOf : []).map((p) =>
    objectFields(spec, p, schema ? [...open, schema] : open)
  );
  for (const p of [...parts, own]) {
    Object.assign(out.properties, p.properties);
    out.required.push(...p.required);
  }
  return out;
}

// The schema's type as far as sending it goes. OpenAPI 3.1: ["array", "null"] is an array.
export function shapeOf(spec: OpenApiSpec, schema: Schema | undefined): "array" | "object" | "other" {
  const s = deref(spec, schema || {});
  const type = Array.isArray(s.type) ? (s.type as string[]).find((t) => t !== "null") : s.type;
  if (type === "array") return "array";
  const isObject = type === "object" || (!type && (!!s.properties || !!s.additionalProperties));
  return isObject || Object.keys(objectFields(spec, s).properties).length ? "object" : "other";
}

// A multipart body's file fields take a Blob in the generated function's argument.
export function blobFields(spec: OpenApiSpec, schema: Schema | undefined): Schema | undefined {
  const { properties, required } = objectFields(spec, schema);
  if (!Object.keys(properties).length) return schema;
  const blob = { [BLOB]: true };
  const field = (v: Schema): Schema => {
    if (isFile(v)) return blob;
    return v?.type === "array" && v.items && isFile(v.items) ? { type: "array", items: blob } : v;
  };
  const { additionalProperties } = deref(spec, schema || {});
  const fields = Object.fromEntries(Object.entries(properties).map(([k, v]) => [k, field(v)]));
  return { type: "object", properties: fields, required, additionalProperties };
}
