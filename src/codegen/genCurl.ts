import { shortType } from "../spec/model";
import { resolveBaseUrl } from "../spec/servers";
import type { OpenApiSpec, EndpointDetail } from "../types";
import { bodyKind, bodyProperties, requestBodyOf } from "./requestBody";

export function genCurl(spec: OpenApiSpec, detail: EndpointDetail, baseUrl: string): string {
  const origin = resolveBaseUrl(spec, baseUrl);
  let path = detail.path;
  const query: string[] = [];
  for (const p of detail.parameters) {
    if (p.in === "path") path = path.replace(`{${p.name}}`, `<${p.name}>`);
    if (p.in === "query") query.push(`${p.name}=<${p.name}>`);
  }
  const qs = query.length ? `?${query.join("&")}` : "";
  const headerLines = detail.parameters
    .filter((p) => p.in === "header")
    .map((p) => ` \\\n  -H '${p.name}: <${p.name}>'`)
    .join("");
  const hasAuth = !!(spec.components?.securitySchemes || spec.securityDefinitions);
  const auth = hasAuth ? ` \\\n  -H 'Authorization: Bearer <token>'` : "";
  let body = "";
  const rb = requestBodyOf(spec, detail);
  if (rb) {
    const kind = bodyKind(rb.contentType);
    const props = bodyProperties(spec, rb.schema);
    if (kind === "multipart") {
      // curl -F builds the multipart body and its boundary itself; "@" uploads a file.
      body = props.map(([k, v]) => ` \\\n  -F '${k}=${v.format === "binary" ? "@" : ""}<${k}>'`).join("");
    } else if (kind === "form") {
      body = props.map(([k]) => ` \\\n  --data-urlencode '${k}=<${k}>'`).join("");
    } else {
      body = ` \\\n  -H 'Content-Type: ${rb.contentType || "application/json"}' \\\n  -d '{ /* ${shortType(rb.schema)} */ }'`;
    }
  }
  return `curl -X ${detail.method} '${origin}${path}${qs}'${headerLines}${auth}${body}`;
}
