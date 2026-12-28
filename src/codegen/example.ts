// Example value for a schema, built like the request body example of Swagger UI 5.32.6. Two differences: dates
// and times are fixed instead of the current time, and a model inside itself is {}.
import { resolveRef } from "../spec/specLoader";
import type { OpenApiSpec, Schema } from "../types";

const STRINGS: Record<string, string> = {
  "date-time": "1970-01-01T00:00:00.000Z",
  date: "1970-01-01",
  time: "00:00:00.000Z",
  uuid: "3fa85f64-5717-4562-b3fc-2c963f66afa6",
  email: "user@example.com",
  hostname: "example.com",
  ipv4: "198.51.100.42",
  ipv6: "2001:0db8:5b96:0000:0000:426f:8e17:642a",
};

// Linux refuses a longer command-line argument (MAX_ARG_STRLEN, 32 pages of 4 KiB —
// https://man7.org/linux/man-pages/man2/execve.2.html), and the example is one argument of curl.
const MAX_BYTES = 32 * 4096;

const isObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);

// Models that link to each other multiply with each level: the example has as many levels as fit.
export function exampleOf(spec: OpenApiSpec, schema: Schema | undefined): unknown {
  let last = expand(spec, schema, 1);
  for (let levels = 2; last.cut && !last.tooLarge; levels++) {
    const next = expand(spec, schema, levels);
    if (next.tooLarge) break;
    last = next;
  }
  return last.value;
}

// The example with at most `levels` objects and arrays inside each other; deeper ones are empty (`cut`).
function expand(spec: OpenApiSpec, schema: Schema | undefined, levels: number) {
  const open = new Set<string>(); // $refs of models being expanded: one that contains itself ends as {}
  let cut = false;
  let tooLarge = false;
  let values = 0; // each takes at least one byte

  const example = (start: Schema | undefined, level: number): unknown => {
    if (++values > MAX_BYTES) tooLarge = true;
    if (tooLarge) return {};
    let s = start;
    const entered: string[] = [];
    while (s?.$ref) {
      const ref: string = s.$ref;
      if (open.has(ref)) s = undefined;
      else {
        open.add(ref);
        entered.push(ref);
        s = resolveRef(spec, ref) as Schema | undefined;
      }
    }
    const value = s && typeof s === "object" ? valueOf(s, level) : {};
    for (const ref of entered) open.delete(ref);
    return value;
  };

  const valueOf = (s: Schema, level: number): unknown => {
    if (s.example !== undefined) return s.example;
    if (Array.isArray(s.examples) && s.examples.length) return s.examples[0];
    if (s.default !== undefined) return s.default;
    if (s.const !== undefined) return s.const;
    if (s.enum?.length) return s.enum[0];
    if (s.allOf?.length) {
      const parts = s.allOf.map((p) => example(p, level));
      if (s.properties) parts.push(object(s, level));
      const objects = parts.filter(isObject);
      return objects.length ? Object.assign({}, ...objects) : parts[0];
    }
    const variants = s.oneOf || s.anyOf;
    if (variants?.length) {
      const value = example(variants[0], level);
      return s.properties && isObject(value) ? { ...object(s, level), ...value } : value;
    }
    // OpenAPI 3.1: ["string", "null"]
    const type = Array.isArray(s.type) ? (s.type as string[]).find((t) => t !== "null") : s.type;
    switch (type ?? (s.items || s.prefixItems ? "array" : "object")) {
      case "string":
        return STRINGS[s.format || ""] ?? text(s);
      case "integer":
      case "number":
        return number(s);
      case "boolean":
        return true;
      case "null":
        return null;
      case "array":
        return array(s, level);
      default:
        return object(s, level);
    }
  };

  const text = ({ minLength, maxLength }: Schema): string => {
    let value = "string";
    if (typeof minLength === "number" && minLength > value.length) {
      if (minLength > MAX_BYTES) tooLarge = true;
      else value = value.repeat(Math.ceil(minLength / value.length)).slice(0, minLength);
    }
    return typeof maxLength === "number" ? value.slice(0, maxLength) : value;
  };

  // exclusiveMinimum: a number in OpenAPI 3.1, true next to `minimum` before.
  const number = ({ minimum, exclusiveMinimum, maximum, multipleOf }: Schema): number => {
    let value = 0;
    if (typeof exclusiveMinimum === "number") value = exclusiveMinimum + 1;
    else if (typeof minimum === "number") value = exclusiveMinimum === true ? minimum + 1 : minimum;
    else if (typeof maximum === "number" && maximum < 0) value = maximum;
    if (Number.isInteger(multipleOf) && (multipleOf as number) > 0)
      value = Math.ceil(value / (multipleOf as number)) * (multipleOf as number);
    return value;
  };

  const array = (s: Schema, level: number): unknown[] => {
    if (level > levels) {
      cut = true;
      return [];
    }
    if (s.prefixItems) return s.prefixItems.map((p) => example(p, level + 1));
    const count = typeof s.minItems === "number" && s.minItems > 1 ? s.minItems : 1;
    if (count > MAX_BYTES) tooLarge = true;
    return tooLarge ? [] : Array.from({ length: count }, () => example(s.items, level + 1));
  };

  const object = (s: Schema, level: number): Record<string, unknown> => {
    // A request does not send read-only properties.
    const fields = Object.entries(s.properties || {}).filter(([, v]) => v?.readOnly !== true);
    const extra = s.additionalProperties;
    if (level > levels && (fields.length || extra)) {
      cut = true;
      return {};
    }
    const entries = fields.map(([k, v]) => [k, example(v, level + 1)]);
    if (extra === true) entries.push(["additionalProp1", {}]);
    else if (isObject(extra)) {
      for (const n of [1, 2, 3]) entries.push([`additionalProp${n}`, example(extra, level + 1)]);
    }
    return Object.fromEntries(entries);
  };

  const value = example(schema, 1);
  if (!tooLarge) tooLarge = Buffer.byteLength(JSON.stringify(value, null, 2)) > MAX_BYTES;
  return { value, cut, tooLarge };
}
