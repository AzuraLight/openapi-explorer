import { refPath, resolveRef } from "./specLoader";
import type {
  OpenApiSpec,
  MediaType,
  ServerObject,
  Operation,
  Parameter,
  ResponseObject,
  EndpointSummary,
  EndpointDetail,
} from "../types";

const HTTP_METHODS = ["get", "post", "put", "patch", "delete", "head", "options", "trace"];

// The model a $ref names: #/components/schemas/X or #/definitions/X. null when it points at anything else,
// also inside a model.
export function refName(ref: string | undefined): string | null {
  const path = refPath(ref);
  const where = path?.slice(0, -1).join("/");
  return path && (where === "components/schemas" || where === "definitions") ? path[path.length - 1] : null;
}

function listOperations(spec: OpenApiSpec, items: OpenApiSpec["paths"]): EndpointSummary[] {
  const out: EndpointSummary[] = [];
  for (const [path, item] of Object.entries(items || {})) {
    for (const [method, op] of Object.entries(resolvePathItem(spec, item) || {})) {
      // Swagger 2.0 has no TRACE, and Swagger UI does not show it there.
      if (!HTTP_METHODS.includes(method) || (method === "trace" && spec.swagger)) continue;
      if (!op || typeof op !== "object") continue;
      const o = op as Operation;
      const tags = [...new Set((Array.isArray(o.tags) ? o.tags : []).filter(Boolean))];
      out.push({
        method: method.toUpperCase(),
        path,
        tags: tags.length ? tags : ["Other"],
        summary: o.summary || "",
        operationId: o.operationId,
      });
    }
  }
  return out;
}

export const listEndpoints = (spec: OpenApiSpec): EndpointSummary[] => listOperations(spec, spec.paths);

const isBefore31 = (spec: OpenApiSpec) => /^3\.0\./.test(spec.openapi || "") || !!spec.swagger;

// The path of a webhook is its name. Webhooks exist since OpenAPI 3.1.
export const listWebhooks = (spec: OpenApiSpec): EndpointSummary[] =>
  isBefore31(spec) ? [] : listOperations(spec, spec.webhooks);

// Swagger UI 5.32.6 resolves a $ref Path Item under `paths`, but leaves out a webhook that is a $ref.
export function withWebhooksInlined(spec: OpenApiSpec): OpenApiSpec {
  if (!spec.webhooks) return spec;
  const webhooks = Object.entries(spec.webhooks).map(([name, item]) => [name, resolvePathItem(spec, item)]);
  return { ...spec, webhooks: Object.fromEntries(webhooks) };
}

// Computed once per loaded spec object: expanding many tags must not regroup every endpoint each time.
const groupCache = new WeakMap<OpenApiSpec, Map<string, EndpointSummary[]>>();
export function groupByTag(spec: OpenApiSpec): Map<string, EndpointSummary[]> {
  const cached = groupCache.get(spec);
  if (cached) return cached;
  const groups = new Map<string, EndpointSummary[]>();
  for (const e of listEndpoints(spec)) {
    for (const tag of e.tags) {
      if (!groups.has(tag)) groups.set(tag, []);
      groups.get(tag)!.push(e);
    }
  }
  groupCache.set(spec, groups);
  return groups;
}

// Resolve a Reference Object, also when it leads to another one. Its own summary/description override the
// target's (OAS 3.1 Reference Object: "SHOULD override that of the referenced component").
export function deref<T extends object>(spec: OpenApiSpec, obj: T & { $ref?: string }): T {
  return derefFrom(spec, obj, new Set());
}

// seen: the references followed so far (a circle ends there).
function derefFrom<T extends object>(spec: OpenApiSpec, obj: T & { $ref?: string }, seen: Set<string>): T {
  if (!obj?.$ref || seen.has(obj.$ref)) return obj;
  seen.add(obj.$ref);
  const target = resolveRef(spec, obj.$ref) as T | null;
  if (!target) return obj;
  const o = obj as { summary?: string; description?: string };
  return {
    ...derefFrom(spec, target, seen),
    ...(o.summary !== undefined ? { summary: o.summary } : {}),
    ...(o.description !== undefined ? { description: o.description } : {}),
  };
}

type PathItem = Record<string, any>;

// A Path Item may itself be a $ref (OAS #pathItemRef) with more fields next to it. Of a field in both, Swagger
// UI 5.32.6 shows the one next to the $ref for OpenAPI 3.1, and the referenced one before.
function resolvePathItem(spec: OpenApiSpec, item: PathItem, seen = new Set<string>()): PathItem {
  if (!item?.$ref || seen.has(item.$ref)) return item;
  const { $ref, ...own } = item;
  seen.add($ref);
  const next = resolveRef(spec, $ref) as PathItem | null;
  if (!next) return item;
  const target = resolvePathItem(spec, next, seen);
  return isBefore31(spec) ? { ...own, ...target } : { ...target, ...own };
}

const pathItemOf = (spec: OpenApiSpec, path: string) =>
  spec.paths?.[path] && resolvePathItem(spec, spec.paths[path]);

export function operationOf(
  spec: OpenApiSpec,
  detail: Pick<EndpointDetail, "path" | "method">
): Operation | undefined {
  return pathItemOf(spec, detail.path)?.[detail.method.toLowerCase()] as Operation | undefined;
}

// Path-level parameters apply to every operation; an operation parameter with the same
// name + in overrides it (Swagger 2.0 / OAS #pathItemParameters).
export function effectiveParameters(spec: OpenApiSpec, path: string, op: Operation): Parameter[] {
  const merged = new Map<string, Parameter>();
  for (const list of [pathItemOf(spec, path)?.parameters, op.parameters]) {
    for (const raw of Array.isArray(list) ? list : []) {
      const p: Parameter | null = deref(spec, raw);
      // Without a name there is nothing to send it as; a Swagger 2 body does not need one.
      if (p && (p.name || p.in === "body")) merged.set(`${p.in}:${p.name}`, p);
    }
  }
  return [...merged.values()];
}

// The first 2xx response with its schema by media type: OpenAPI 3 `content`, Swagger 2 `schema` + `produces`.
export function successResponse(
  spec: OpenApiSpec,
  op: Operation | undefined
): { code: string; content: Record<string, MediaType> } | undefined {
  const ok = Object.entries(op?.responses || {}).find(([code]) => code.startsWith("2"));
  if (!ok) return undefined;
  const r = deref(spec, ok[1] as ResponseObject) as ResponseObject | null;
  let content = r?.content || {};
  if (r?.schema) {
    const types = op?.produces || spec.produces || [""];
    content = Object.fromEntries(types.map((type) => [type, { schema: r.schema }]));
  }
  return { code: ok[0], content };
}

// Where an operation is sent: its own `servers`, or else its path's, or else the spec's.
export function serversOf(spec: OpenApiSpec, detail: Pick<EndpointDetail, "path" | "method">): OpenApiSpec {
  const own = [operationOf(spec, detail)?.servers, pathItemOf(spec, detail.path)?.servers];
  const servers = own.find((s) => Array.isArray(s) && s.length) as ServerObject[] | undefined;
  return servers && !spec.swagger ? { ...spec, servers } : spec;
}

export function endpointDetail(spec: OpenApiSpec, path: string, method: string): EndpointDetail | null {
  const op = operationOf(spec, { path, method });
  if (!op) return null;
  const parameters = effectiveParameters(spec, path, op)
    .filter((p) => p.in !== "body" && p.in !== "formData")
    .map((p) => ({ name: p.name || "", in: p.in || "" }));
  return { method: method.toUpperCase(), path, summary: op.summary || "", parameters };
}
