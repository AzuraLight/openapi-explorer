// Names in the generated code: valid TypeScript identifiers, each used once.
import { getSchemas } from "../spec/specLoader";
import type { OpenApiSpec } from "../types";

// Words tsc 5.9.3 (strict, ES module) refuses as the name of a function, an argument or a type.
const RESERVED = (
  "break case catch class const continue debugger default delete do else enum export extends false finally " +
  "for function if implements import in instanceof interface let new null package private protected public " +
  "return static super switch this throw true try typeof var void while with yield await"
).split(" ");
const RESERVED_VALUES = [...RESERVED, "arguments", "eval"];
const RESERVED_TYPES = [
  ...RESERVED,
  ..."any as bigint boolean infer keyof never number object readonly string symbol undefined unique unknown".split(
    " "
  ),
  // Types the generated code itself uses.
  "Promise",
  "Record",
  "Blob",
];
// What the generated functions call.
const CALLED = ["fetch", "axios", "encodeURIComponent"];

// The name itself, or else _name, _name2, _name3, … whichever is free. `last` keeps the number each name
// got to, so thousands of equal names do not all count from the start.
export function freeName(name: string, taken: Set<string>, last = new Map<string, number>()): string {
  let n = name;
  let i = last.get(name) ?? 0;
  while (taken.has(n)) n = `_${name}${++i > 1 ? i : ""}`;
  last.set(name, i);
  return n;
}

function camelize(s: string): string {
  return s
    .split(/(?:[^\p{ID_Continue}]|_)+/u)
    .filter(Boolean)
    .map((p, i) =>
      i === 0 ? p.charAt(0).toLowerCase() + p.slice(1) : p.charAt(0).toUpperCase() + p.slice(1)
    )
    .join("");
}

// A function or argument name: camelCase, with "_" in front when it would start with a digit, be empty,
// be a reserved word or one of `taken`.
export function valueName(s: string, taken: string[] = []): string {
  const c = camelize(s);
  return freeName(/^\p{ID_Start}/u.test(c) ? c : `_${c}`, new Set([...RESERVED_VALUES, ...CALLED, ...taken]));
}

const TYPE_NAME = /^[\p{ID_Start}$_][\p{ID_Continue}$]*$/u;

// PascalCase like openapi-typescript's --root-types: "My.Dto" → MyDto.
function pascalize(s: string): string {
  const c = s
    .split(/[^\p{ID_Continue}$]+/u)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join("");
  return TYPE_NAME.test(c) ? c : `_${c}`;
}

export interface TypeNames {
  (model: string): string;
  spec: OpenApiSpec;
}

// Model name → type name. A model whose name is a valid type name keeps it; the others get what is left.
const cache = new WeakMap<OpenApiSpec, Map<string, string>>();
export function typeNames(spec: OpenApiSpec): TypeNames {
  let names = cache.get(spec);
  if (!names) {
    names = new Map();
    const taken = new Set(RESERVED_TYPES);
    const isValid = (m: string) => TYPE_NAME.test(m) && !RESERVED_TYPES.includes(m);
    const models = Object.keys(getSchemas(spec));
    for (const m of models.filter(isValid)) {
      names.set(m, m);
      taken.add(m);
    }
    const last = new Map<string, number>();
    for (const m of models.filter((x) => !isValid(x))) {
      const n = freeName(TYPE_NAME.test(m) ? m : pascalize(m), taken, last);
      names.set(m, n);
      taken.add(n);
    }
    cache.set(spec, names);
  }
  const known = names;
  return Object.assign((m: string) => known.get(m) ?? pascalize(m), { spec });
}
