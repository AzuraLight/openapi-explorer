// ---- TS type generation ----
// Reference: openapi-typescript 7.13.0's actual output.
import { operationOf, refName, successResponseSchema } from "../spec/model";
import { getSchemas } from "../spec/specLoader";
import type { OpenApiSpec, Schema, EndpointDetail } from "../types";

const IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
export const propKey = (k: string) => (IDENT.test(k) ? k : JSON.stringify(k));

// Parenthesize a union/intersection before `[]` or `&` so precedence stays as written.
const paren = (t: string) => (/[|&]/.test(t) && !/^\{[\s\S]*\}$/.test(t) ? `(${t})` : t);

export function tsType(schema?: Schema): string {
  if (!schema || typeof schema !== "object") return "unknown";
  const t = tsTypeCore(schema);
  // OAS 3.0 `nullable: true` → `| null`
  return schema.nullable === true && !/(^|\| )null$/.test(t) ? `${t} | null` : t;
}

export const BLOB = "x-oae-blob"; // marks a multipart file field (see blobFields)

function tsTypeCore(schema: Schema): string {
  if (schema[BLOB]) return "Blob";
  if (schema.$ref) return refName(schema.$ref) ?? "unknown";
  if (schema.allOf) return schema.allOf.map((s) => paren(tsType(s))).join(" & ");
  if (schema.oneOf) return schema.oneOf.map(tsType).join(" | ");
  if (schema.anyOf) return schema.anyOf.map(tsType).join(" | ");
  if (schema.enum) return schema.enum.map((e) => JSON.stringify(e)).join(" | ");
  const type = schema.type as unknown;
  // OAS 3.1 type arrays: ["string", "null"] → string | null
  if (Array.isArray(type)) {
    return type.map((x) => (x === "null" ? "null" : tsTypeCore({ ...schema, type: x }))).join(" | ");
  }
  switch (type) {
    case "array":
      return `${paren(tsType(schema.items))}[]`;
    case "integer":
    case "number":
      return "number";
    case "boolean":
      return "boolean";
    case "string":
      return "string";
    case "null":
      return "null";
    case "object":
    case undefined:
      return objectType(schema);
    default:
      return "unknown";
  }
}

function objectType(schema: Schema): string {
  const ap = schema.additionalProperties as Schema | boolean | undefined;
  const parts: string[] = [];
  if (schema.properties) parts.push(inlineObject(schema));
  if (ap === true || (ap && typeof ap === "object")) {
    const v = ap === true || Object.keys(ap).length === 0 ? "unknown" : tsType(ap);
    parts.push(`{\n  [key: string]: ${v};\n}`);
  }
  if (parts.length) return parts.join(" & ");
  return schema.type === "object" ? "Record<string, never>" : "unknown";
}

function inlineObject(schema: Schema): string {
  const req = new Set(schema.required || []);
  const lines = Object.entries(schema.properties || {}).map(
    ([k, v]) => `  ${propKey(k)}${req.has(k) ? "" : "?"}: ${tsType(v)};`
  );
  return `{\n${lines.join("\n")}\n}`;
}

function collectRefs(schema: unknown, set: Set<string>): void {
  if (!schema || typeof schema !== "object") return;
  if (Array.isArray(schema)) {
    schema.forEach((s) => collectRefs(s, set));
    return;
  }
  const s = schema as Schema;
  if (typeof s.$ref === "string") {
    const n = refName(s.$ref);
    if (n) set.add(n);
  }
  collectRefs(s.items, set);
  for (const key of ["allOf", "oneOf", "anyOf"] as const) collectRefs(s[key], set);
  if (s.properties) Object.values(s.properties).forEach((v) => collectRefs(v, set));
  if (s.additionalProperties && typeof s.additionalProperties === "object")
    collectRefs(s.additionalProperties, set);
}

// One model: an interface for a plain object with properties, otherwise a type alias
// (top-level enum, allOf, array, primitives — like openapi-typescript).
function modelBlock(name: string, schema: Schema): string {
  const head = schema.description ? `/** ${schema.description} */\n` : "";
  const plainObject =
    !schema.$ref &&
    !schema.allOf &&
    !schema.oneOf &&
    !schema.anyOf &&
    !schema.enum &&
    !schema.additionalProperties &&
    !schema.nullable &&
    (schema.type === "object" || schema.type === undefined) &&
    !!schema.properties;
  if (!plainObject) return `${head}export type ${name} = ${tsType(schema)};`;
  const req = new Set(schema.required || []);
  const lines = Object.entries(schema.properties || {}).map(([k, v]) => {
    const doc = v.description ? `  /** ${v.description} */\n` : "";
    return `${doc}  ${propKey(k)}${req.has(k) ? "" : "?"}: ${tsType(v)};`;
  });
  return `${head}export interface ${name} {\n${lines.join("\n")}\n}`;
}

// The model and every model it depends on, each once. Iterative (no recursion): deeply chained
// specs with thousands of models do not overflow the stack.
export function genTsForModel(spec: OpenApiSpec, name: string, seen = new Set<string>()): string {
  const schemas = getSchemas(spec);
  if (!schemas[name]) return seen.has(name) ? "" : `// ${name} (no definition)`;
  const blocks: string[] = [];
  const queue = [name];
  for (let i = 0; i < queue.length; i++) {
    const n = queue[i];
    if (seen.has(n) || !schemas[n]) continue;
    seen.add(n);
    blocks.push(modelBlock(n, schemas[n]));
    const deps = new Set<string>();
    collectRefs(schemas[n], deps);
    for (const d of deps) if (!seen.has(d) && schemas[d]) queue.push(d);
  }
  return blocks.join("\n\n");
}

export function modelsFor(spec: OpenApiSpec, schema: Schema | undefined, seen = new Set<string>()): string {
  const deps = new Set<string>();
  collectRefs(schema, deps);
  const blocks: string[] = [];
  for (const d of deps) {
    if (getSchemas(spec)[d]) {
      const b = genTsForModel(spec, d, seen);
      if (b) blocks.push(b);
    }
  }
  return blocks.join("\n\n");
}

export function genTsForEndpoint(spec: OpenApiSpec, detail: EndpointDetail): string {
  const out = `// ${detail.method} ${detail.path}${detail.summary ? `  —  ${detail.summary}` : ""}\n`;
  const schema = successResponseSchema(spec, operationOf(spec, detail));
  if (!schema) return out + `type Response = void;`;
  const models = modelsFor(spec, schema);
  return out + (models ? models + "\n\n" : "") + `type Response = ${tsType(schema)};`;
}
