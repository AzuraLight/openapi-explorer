// Reference: openapi-typescript 7.13.0's actual output.
import { refName } from "../spec/model";
import { getSchemas, resolveRef } from "../spec/specLoader";
import type { OpenApiSpec, Schema, EndpointDetail } from "../types";
import { freeName, typeNames, type TypeNames } from "./names";
import { responseOf, type ResponseBody } from "./requestBody";

const IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
export const propKey = (k: string) => (IDENT.test(k) ? k : JSON.stringify(k));

// Text of the spec inside a block comment must not end it (written like openapi-typescript does), and
// inside a line comment it must stay on the line.
const blockText = (s: unknown) => String(s).replace(/\*\//g, "*\\/");
const lineText = (s: string) =>
  s
    .split(/[\r\n\u2028\u2029]/)
    .map((line) => line.trim())
    .filter(Boolean)
    .join(" ");

export const endpointComment = (d: EndpointDetail): string =>
  lineText(`// ${d.method} ${d.path}${d.summary ? `  —  ${d.summary}` : ""}`);

// A union or intersection that is not inside brackets or a string literal.
function isCompound(t: string): boolean {
  let depth = 0;
  for (const c of t.replace(/"(?:[^"\\]|\\.)*"/g, "")) {
    if ("{[(<".includes(c)) depth++;
    else if ("}])>".includes(c)) depth--;
    else if (!depth && (c === "|" || c === "&")) return true;
  }
  return false;
}

// Parenthesize a union/intersection before `[]` or `&` so precedence stays as written.
const paren = (t: string) => (isCompound(t) ? `(${t})` : t);

export function tsType(schema: Schema | undefined, names: TypeNames): string {
  if (!schema || typeof schema !== "object") return "unknown";
  const t = tsTypeCore(schema, names);
  // OAS 3.0 `nullable: true` → `| null`
  return schema.nullable === true && !/(^|\| )null$/.test(t) ? `${t} | null` : t;
}

export const BLOB = "x-oae-blob"; // marks a multipart file field (see blobFields)

function tsTypeCore(schema: Schema, names: TypeNames): string {
  if (schema[BLOB]) return "Blob";
  if (schema.$ref) return refType(schema.$ref, names);
  if (schema.allOf || schema.oneOf || schema.anyOf) return composedType(schema, names);
  if (schema.const !== undefined) return JSON.stringify(schema.const);
  if (Array.isArray(schema.enum)) return schema.enum.map((e) => JSON.stringify(e)).join(" | ") || "never";
  const type = schema.type as unknown;
  // OAS 3.1 type arrays: ["string", "null"] → string | null
  if (Array.isArray(type)) {
    const types = type.map((x) => (x === "null" ? "null" : tsTypeCore({ ...schema, type: x }, names)));
    return types.join(" | ") || "never";
  }
  switch (type) {
    case "array":
      if (schema.prefixItems) return `[${schema.prefixItems.map((s) => tsType(s, names)).join(", ")}]`;
      return `${paren(tsType(schema.items, names))}[]`;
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
      return objectType(schema, names);
    default:
      return "unknown";
  }
}

// A model is its name; what else a $ref points at (a property of a model) is written out.
const writing = new Set<string>(); // such $refs being written: one inside itself ends as unknown
function refType(ref: string, names: TypeNames): string {
  const model = refName(ref);
  if (model) return getSchemas(names.spec)[model] ? names(model) : "unknown";
  if (writing.has(ref)) return "unknown";
  writing.add(ref);
  try {
    return tsType(resolveRef(names.spec, ref) as Schema | undefined, names);
  } finally {
    writing.delete(ref);
  }
}

// All of: the schema's own properties, allOf, one of oneOf, any of anyOf.
function composedType(schema: Schema, names: TypeNames): string {
  const parts: string[] = [];
  if (schema.properties || schema.additionalProperties) parts.push(objectType(schema, names));
  for (const s of schema.allOf || []) parts.push(tsType(s, names));
  for (const list of [schema.oneOf, schema.anyOf]) {
    if (list?.length) parts.push(list.map((s) => tsType(s, names)).join(" | "));
  }
  return parts.length === 1 ? parts[0] : parts.map(paren).join(" & ") || "unknown";
}

function objectType(schema: Schema, names: TypeNames): string {
  const ap = schema.additionalProperties as Schema | boolean | undefined;
  const parts: string[] = [];
  if (schema.properties) parts.push(inlineObject(schema, names));
  if (ap === true || (ap && typeof ap === "object")) {
    const v = ap === true || Object.keys(ap).length === 0 ? "unknown" : tsType(ap, names);
    parts.push(`{\n  [key: string]: ${v};\n}`);
  }
  if (parts.length) return parts.join(" & ");
  return schema.type === "object" ? "Record<string, never>" : "unknown";
}

function inlineObject(schema: Schema, names: TypeNames): string {
  const req = new Set(schema.required || []);
  const lines = Object.entries(schema.properties || {}).map(
    ([k, v]) => `  ${propKey(k)}${req.has(k) ? "" : "?"}: ${tsType(v, names)};`
  );
  return `{\n${lines.join("\n")}\n}`;
}

// The models a schema uses. followed: the $refs to something else that were looked into.
function collectRefs(
  spec: OpenApiSpec,
  schema: unknown,
  set: Set<string>,
  followed = new Set<string>()
): void {
  if (!schema || typeof schema !== "object") return;
  const collect = (s: unknown) => collectRefs(spec, s, set, followed);
  if (Array.isArray(schema)) {
    schema.forEach(collect);
    return;
  }
  const s = schema as Schema;
  if (typeof s.$ref === "string") {
    const n = refName(s.$ref);
    if (n) set.add(n);
    else if (!followed.has(s.$ref)) {
      followed.add(s.$ref);
      collect(resolveRef(spec, s.$ref));
    }
  }
  collect(s.items);
  collect(s.prefixItems);
  for (const key of ["allOf", "oneOf", "anyOf"] as const) collect(s[key]);
  if (s.properties) Object.values(s.properties).forEach(collect);
  collect(s.additionalProperties);
}

// One model: an interface for a plain object with properties, otherwise a type alias
// (top-level enum, allOf, array, primitives — like openapi-typescript).
function modelBlock(name: string, schema: Schema, names: TypeNames): string {
  const head = schema.description ? `/** ${blockText(schema.description)} */\n` : "";
  const plainObject =
    !schema.$ref &&
    !schema.allOf &&
    !schema.oneOf &&
    !schema.anyOf &&
    !schema.enum &&
    schema.const === undefined &&
    !schema.additionalProperties &&
    !schema.nullable &&
    (schema.type === "object" || schema.type === undefined) &&
    !!schema.properties;
  if (!plainObject) return `${head}export type ${name} = ${tsType(schema, names)};`;
  const req = new Set(schema.required || []);
  const lines = Object.entries(schema.properties || {}).map(([k, v]) => {
    const doc = v?.description ? `  /** ${blockText(v.description)} */\n` : "";
    return `${doc}  ${propKey(k)}${req.has(k) ? "" : "?"}: ${tsType(v, names)};`;
  });
  return `${head}export interface ${name} {\n${lines.join("\n")}\n}`;
}

// The model and every model it depends on, each once. Iterative (no recursion): deeply chained
// specs with thousands of models do not overflow the stack.
export function genTsForModel(spec: OpenApiSpec, name: string, seen = new Set<string>()): string {
  const schemas = getSchemas(spec);
  if (!schemas[name]) return seen.has(name) ? "" : lineText(`// ${name} (no definition)`);
  const blocks: string[] = [];
  const queue = [name];
  for (let i = 0; i < queue.length; i++) {
    const n = queue[i];
    if (seen.has(n) || !schemas[n]) continue;
    seen.add(n);
    blocks.push(modelBlock(typeNames(spec)(n), schemas[n], typeNames(spec)));
    const deps = new Set<string>();
    collectRefs(spec, schemas[n], deps);
    for (const d of deps) if (!seen.has(d) && schemas[d]) queue.push(d);
  }
  return blocks.join("\n\n");
}

// Every model these schemas use, each once.
export function modelsFor(
  spec: OpenApiSpec,
  schema: Schema | (Schema | undefined)[],
  seen = new Set<string>()
): string {
  const deps = new Set<string>();
  collectRefs(spec, schema, deps);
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
  const out = `${endpointComment(detail)}\n`;
  const response = responseOf(spec, detail);
  const names = typeNames(spec);
  const seen = new Set<string>();
  const models = response.schema ? modelsFor(spec, response.schema, seen) : "";
  const alias = freeName("Response", new Set([...seen].map(names)));
  return out + (models ? models + "\n\n" : "") + `type ${alias} = ${responseType(response, names)};`;
}

// The type of a response body, whether or not the operation may also answer without one.
export function responseType({ read, schema }: ResponseBody, names: TypeNames): string {
  if (read === "json") return tsType(schema, names);
  return { text: "string", blob: "Blob", none: "void" }[read];
}
