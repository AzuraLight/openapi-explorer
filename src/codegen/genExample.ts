// ---- Request body example (JSON) generation ----
import { refName } from "../spec/model";
import { getSchemas } from "../spec/specLoader";
import type { OpenApiSpec, Schema, Operation, EndpointDetail } from "../types";

function exampleForSchema(spec: OpenApiSpec, schema: Schema | undefined, seen = new Set<string>()): unknown {
  if (!schema) return null;
  if (schema.example !== undefined) return schema.example;
  if (schema.$ref) {
    const name = refName(schema.$ref);
    if (name && !seen.has(name)) {
      seen.add(name);
      const resolved = getSchemas(spec)[name];
      return exampleForSchema(spec, resolved, seen);
    }
    return {};
  }
  if (schema.allOf) {
    return Object.assign({}, ...schema.allOf.map((s) => exampleForSchema(spec, s, seen)));
  }
  if (schema.enum && schema.enum.length) return schema.enum[0];
  if (schema.type === "array") return [exampleForSchema(spec, schema.items, seen)];
  if ((schema.type === "object" || !schema.type) && schema.properties) {
    const obj: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(schema.properties)) obj[k] = exampleForSchema(spec, v, seen);
    return obj;
  }
  switch (schema.type) {
    case "integer":
    case "number":
      return 0;
    case "boolean":
      return false;
    case "string":
      return schema.format === "date-time" ? new Date(0).toISOString() : "";
    default:
      return null;
  }
}

export function exampleRequestBody(spec: OpenApiSpec, detail: EndpointDetail): string {
  const op = spec.paths?.[detail.path]?.[detail.method.toLowerCase()] as Operation | undefined;
  const content = op?.requestBody?.content || {};
  const mime = Object.keys(content)[0];
  const schema = mime ? content[mime].schema : null;
  if (!schema) return "";
  try {
    return JSON.stringify(exampleForSchema(spec, schema), null, 2);
  } catch {
    return "";
  }
}
