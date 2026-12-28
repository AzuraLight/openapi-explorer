// Minimal OpenAPI types (loose — absorbs variance across real-world specs)
export interface OpenApiSpec {
  openapi?: string;
  swagger?: string;
  info?: { title?: string; version?: string };
  basePath?: string; // Swagger 2
  host?: string; // Swagger 2
  schemes?: string[]; // Swagger 2
  consumes?: string[]; // Swagger 2 (global)
  produces?: string[]; // Swagger 2 (global)
  servers?: ServerObject[]; // OpenAPI 3
  // Path Item: operations by method, plus path-level `parameters` (and summary/description/servers).
  paths?: Record<string, Record<string, any>>;
  webhooks?: Record<string, Record<string, any>>; // OpenAPI 3.1: Path Items by name
  components?: { schemas?: Record<string, Schema>; securitySchemes?: Record<string, SecurityScheme> };
  definitions?: Record<string, Schema>;
  securityDefinitions?: Record<string, SecurityScheme>; // Swagger 2
  security?: SecurityRequirement[];
}

export interface SecurityScheme {
  $ref?: string;
  type?: string;
  scheme?: string; // type "http"
  in?: string; // type "apiKey"
  name?: string; // type "apiKey"
}

// Scheme names that are all needed; of a list of these, one is enough.
type SecurityRequirement = Record<string, string[]>;

export interface ServerObject {
  url?: string;
  variables?: Record<string, { default?: string | number | boolean }>;
}

export interface Operation {
  tags?: string[];
  summary?: string;
  description?: string;
  operationId?: string;
  parameters?: Parameter[];
  consumes?: string[]; // Swagger 2
  produces?: string[]; // Swagger 2
  servers?: ServerObject[]; // OpenAPI 3
  requestBody?: { required?: boolean; content?: Record<string, MediaType> };
  responses?: Record<string, ResponseObject>;
  security?: SecurityRequirement[]; // overrides the spec's
  [k: string]: unknown;
}

export interface Parameter {
  $ref?: string;
  name?: string;
  in?: string;
  required?: boolean;
  description?: string;
  schema?: Schema; // OpenAPI 3, and Swagger 2 `in: body`
  content?: Record<string, MediaType>; // OpenAPI 3, instead of `schema`
  style?: string; // OpenAPI 3
  explode?: boolean; // OpenAPI 3
  collectionFormat?: string; // Swagger 2
  type?: string; // Swagger 2 non-body parameters (incl. "file" for formData)
  format?: string;
  items?: Schema;
  enum?: unknown[];
}

export interface MediaType {
  schema?: Schema;
  example?: unknown;
  examples?: Record<string, { $ref?: string; value?: unknown }>;
}

export interface ResponseObject {
  $ref?: string;
  description?: string;
  content?: Record<string, MediaType>; // OpenAPI 3
  schema?: Schema; // Swagger 2
}

export interface Schema {
  $ref?: string;
  type?: string;
  format?: string;
  description?: string;
  enum?: unknown[];
  const?: unknown; // OpenAPI 3.1
  items?: Schema;
  prefixItems?: Schema[]; // OpenAPI 3.1
  properties?: Record<string, Schema>;
  required?: string[];
  allOf?: Schema[];
  oneOf?: Schema[];
  anyOf?: Schema[];
  [k: string]: unknown;
}

export interface HttpResponse {
  ok: boolean;
  status: number;
  contentType: string;
  body: string;
  url?: string; // where redirects ended, if they are followed
}

export type Fetcher = (url: string) => Promise<HttpResponse>;

// Structured results
export interface EndpointSummary {
  method: string;
  path: string; // a webhook's name for webhooks
  tags: string[]; // tree nodes it is listed under; never empty
  summary: string;
  operationId?: string;
}

interface ParamDetail {
  name: string;
  in: string;
}

export interface EndpointDetail {
  method: string;
  path: string;
  summary: string;
  parameters: ParamDetail[]; // without the Swagger 2 body / formData ones (see requestBodyOf)
}
