// Request body of an operation, shared by the client and cURL generators.
import { deref, effectiveParameters, operationOf, refName } from "../spec/model";
import { getSchemas } from "../spec/specLoader";
import type { OpenApiSpec, Schema, Parameter, EndpointDetail } from "../types";
import { BLOB } from "./genTypes";

// Parameter schema (OAS 3 `schema`, Swagger 2 inline type/items/enum).
export function paramSchema(p: Parameter): Schema {
  return p.schema || { type: p.type, format: p.format, items: p.items, enum: p.enum };
}

// Request body: OAS 3 requestBody (first media type), Swagger 2 `in: body` / `in: formData`.
export function requestBodyOf(
  spec: OpenApiSpec,
  detail: EndpointDetail
): { schema: Schema | undefined; contentType: string } | null {
  const op = operationOf(spec, detail);
  if (!op) return null;
  if (op.requestBody) {
    const rb = deref(spec, op.requestBody as typeof op.requestBody & { $ref?: string });
    const content = rb.content || {};
    const mime = Object.keys(content)[0];
    return mime ? { schema: content[mime]?.schema, contentType: mime } : null;
  }
  if (!spec.swagger) return null;
  const params = effectiveParameters(spec, detail.path, op);
  const consumes = op.consumes || spec.consumes || [];
  const body = params.find((p) => p.in === "body");
  if (body) return { schema: body.schema, contentType: consumes[0] || "application/json" };
  const form = params.filter((p) => p.in === "formData");
  if (!form.length) return null;
  const properties: Record<string, Schema> = {};
  for (const p of form) {
    properties[p.name || ""] = p.type === "file" ? { type: "string", format: "binary" } : paramSchema(p);
  }
  const required = form.filter((p) => p.required).map((p) => p.name || "");
  const multipart = consumes.includes("multipart/form-data") || form.some((p) => p.type === "file");
  return {
    schema: { type: "object", properties, required },
    contentType: multipart ? "multipart/form-data" : "application/x-www-form-urlencoded",
  };
}

// Properties of a body schema (following one $ref) — for form fields.
export function bodyProperties(spec: OpenApiSpec, schema: Schema | undefined): [string, Schema][] {
  const s = schema?.$ref ? getSchemas(spec)[refName(schema.$ref) || ""] : schema;
  return Object.entries(s?.properties || {});
}

// A multipart body's binary fields take a Blob (a file) in the generated function's argument.
export function blobFields(spec: OpenApiSpec, schema: Schema | undefined): Schema | undefined {
  const props = bodyProperties(spec, schema);
  if (!props.length) return schema;
  const base = schema?.$ref ? getSchemas(spec)[refName(schema.$ref) || ""] : schema;
  const isBin = (v: Schema) => v.format === "binary" || v.format === "byte";
  const properties = Object.fromEntries(
    props.map(([k, v]) => [
      k,
      isBin(v)
        ? { [BLOB]: true }
        : v.type === "array" && v.items && isBin(v.items)
          ? { type: "array", items: { [BLOB]: true } }
          : v,
    ])
  );
  return { ...base, properties };
}

export type BodyKind = "json" | "multipart" | "form";
export const bodyKind = (contentType: string): BodyKind =>
  /multipart\/form-data/i.test(contentType)
    ? "multipart"
    : /x-www-form-urlencoded/i.test(contentType)
      ? "form"
      : "json";
