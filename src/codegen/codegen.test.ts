// Code generation defects, including those found on 2026-11-13.
// Reference for types: openapi-typescript 7.13.0's actual output.
// Done criterion: the generated code passes `tsc --noEmit`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { callClient, compileErrors, curlArgs } from "../../test/helpers/generated";
import { endpointDetail } from "../spec/model";
import { genFetchClient, genAxiosClient } from "./genClient";
import { genCurl } from "./genCurl";
import { genTsForModel, genTsForEndpoint } from "./genTypes";
import type { OpenApiSpec } from "../types";

const spec = {
  openapi: "3.1.0",
  info: { title: "t", version: "1" },
  servers: [{ url: "https://h.example/api/v1" }],
  paths: {
    "/users/{user-id}": {
      get: {
        operationId: "123-get-user",
        parameters: [
          { name: "user-id", in: "path", required: true, schema: { type: "string" } },
          { name: "page", in: "query", schema: { type: "integer" } },
          { name: "ids", in: "query", schema: { type: "array", items: { type: "integer" } } },
          { name: "X-Trace-Id", in: "header", required: true, schema: { type: "string" } },
        ],
        responses: {
          "200": {
            description: "ok",
            content: { "application/json": { schema: { $ref: "#/components/schemas/Dto" } } },
          },
        },
      },
    },
    "/items": {
      post: {
        requestBody: {
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["n"],
                properties: { n: { type: "integer" }, o: { type: "object" } },
              },
            },
          },
        },
        responses: { "204": { description: "no content" } },
      },
    },
    "/upload": {
      post: {
        requestBody: {
          content: {
            "multipart/form-data": {
              schema: {
                type: "object",
                properties: { file: { type: "string", format: "binary" }, note: { type: "string" } },
              },
            },
          },
        },
        responses: {
          "200": {
            description: "ok",
            content: { "application/json": { schema: { $ref: "#/components/schemas/Status" } } },
          },
        },
      },
    },
    "/login": {
      post: {
        requestBody: {
          content: {
            "application/x-www-form-urlencoded": {
              schema: { type: "object", properties: { user: { type: "string" }, pass: { type: "string" } } },
            },
          },
        },
        responses: { "200": { description: "ok" } },
      },
    },
  },
  components: {
    schemas: {
      Dto: {
        type: "object",
        required: ["id"],
        properties: {
          id: { type: "string" },
          "display-name": { type: "string" },
          t: { type: ["string", "null"] },
          n30: { type: "string", nullable: true },
          anyv: {},
          map: { type: "object", additionalProperties: { type: "integer" } },
          free: { type: "object", additionalProperties: true },
          status: { $ref: "#/components/schemas/Status" },
          child: { $ref: "#/components/schemas/Child" },
        },
      },
      Status: { type: "string", enum: ["A", "B"] },
      Child: {
        allOf: [
          { $ref: "#/components/schemas/Base" },
          { type: "object", properties: { extra: { type: "boolean" } } },
        ],
      },
      Base: { type: "object", properties: { b: { type: "string" } } },
      List: { type: "array", items: { $ref: "#/components/schemas/Base" } },
    },
  },
} as unknown as OpenApiSpec;

const get = (p: string, m: string) => endpointDetail(spec, p, m)!;

test("E6: keys that are not identifiers are quoted; 3.1 type arrays and 3.0 nullable give | null; unknown, not any; additionalProperties index signatures", () => {
  const ts = genTsForModel(spec, "Dto");
  assert.match(ts, /"display-name"\?: string;/);
  assert.match(ts, /\bt\?: string \| null;/);
  assert.match(ts, /n30\?: string \| null;/);
  assert.match(ts, /anyv\?: unknown;/);
  assert.match(ts, /map\?: \{\s*\[key: string\]: number;\s*\};/);
  assert.match(ts, /free\?: \{\s*\[key: string\]: unknown;\s*\};/);
  assert.doesNotMatch(ts, /\bany\b/);
});

test("E7/E8: top-level enum, allOf and array models are type aliases, not empty interfaces", () => {
  assert.match(genTsForModel(spec, "Status"), /export type Status = "A" \| "B";/);
  assert.match(genTsForModel(spec, "Child"), /export type Child = Base & \{\s*extra\?: boolean;\s*\};/);
  assert.match(genTsForModel(spec, "List"), /export type List = Base\[\];/);
  assert.doesNotMatch(genTsForModel(spec, "Child"), /interface Child \{\s*\}/);
});

test("E5/E9: path variables are substituted, names are identifiers, header params are arguments, unset query params are left out", () => {
  const code = genFetchClient(spec, get("/users/{user-id}", "GET"), "https://h.example/docs");
  assert.doesNotMatch(code, /function 123/);
  assert.match(code, /export async function _123GetUser\(/);
  assert.match(code, /userId: string/);
  assert.match(code, /\/users\/\$\{encodeURIComponent\(userId\)\}/);
  assert.match(code, /"X-Trace-Id": headers\["X-Trace-Id"\]/);
  assert.match(code, /ids\?: number\[\]/);
  assert.doesNotMatch(code, /new URLSearchParams\(query as Record<string, string>\)/);
});

test("bodies use TS types; 204/void responses do not call res.json()", () => {
  const code = genFetchClient(spec, get("/items", "POST"), "https://h.example/docs");
  assert.match(code, /body: \{\s*n: number;\s*o\?: Record<string, never>;\s*\}/);
  assert.match(code, /Promise<void>/);
  assert.doesNotMatch(code, /res\.json\(\)/);
});

test("multipart bodies are sent as FormData, urlencoded as URLSearchParams; cURL uses -F / --data-urlencode", () => {
  const up = genFetchClient(spec, get("/upload", "POST"), "https://h.example/docs");
  assert.match(up, /new FormData\(\)/);
  assert.doesNotMatch(up, /JSON\.stringify\(body\)/);
  assert.doesNotMatch(up, /"Content-Type": "application\/json"/);
  const login = genFetchClient(spec, get("/login", "POST"), "https://h.example/docs");
  assert.match(login, /new URLSearchParams\(/);
  assert.match(login, /"Content-Type": "application\/x-www-form-urlencoded"/);
  const curlUp = genCurl(spec, get("/upload", "POST"), "https://h.example/docs");
  assert.match(curlUp, /-F 'file=@<file>'/);
  assert.doesNotMatch(curlUp, /Content-Type: multipart\/form-data/);
  assert.match(
    genCurl(spec, get("/login", "POST"), "https://h.example/docs"),
    /--data-urlencode 'user=<user>'/
  );
});

test("deeply chained models do not overflow the stack and each model is emitted once", () => {
  const schemas: Record<string, unknown> = {};
  const N = 5000;
  for (let i = 0; i < N; i++) {
    schemas[`M${i}`] = {
      type: "object",
      properties: { next: { $ref: `#/components/schemas/M${(i + 1) % N}` } },
    };
  }
  const big = {
    openapi: "3.0.0",
    info: { title: "b", version: "1" },
    paths: {},
    components: { schemas },
  } as unknown as OpenApiSpec;
  const ts = genTsForModel(big, "M0");
  assert.equal((ts.match(/export interface /g) || []).length, N);
});

// ---------------- names, comments, schemas and requests the generators got wrong ----------------

const str = { type: "string" };
const model = (n: string) => ({ $ref: `#/components/schemas/${n}` });
const ok = (schema: object) => ({
  "200": { description: "ok", content: { "application/json": { schema } } },
});
const tricky = {
  openapi: "3.1.0",
  info: { title: "t", version: "1" },
  servers: [{ url: "https://h.example" }],
  paths: {
    "/it's/{body}/{a-b}/{a_b}/{ids}/{res}": {
      delete: {
        operationId: "delete",
        summary: "first line\nprocess.exit(1)\r\nlast",
        parameters: [
          ...["body", "a-b", "a_b", "res"].map((name) => ({ name, in: "path", required: true, schema: str })),
          { name: "ids", in: "path", required: true, schema: { type: "array", items: str } },
          { name: "sid", in: "cookie", required: true, schema: str },
          { name: "n", in: "cookie", schema: { type: "integer" } },
        ],
        requestBody: {
          content: {
            "application/json": {
              schema: { type: "object", properties: { ab: str, it: { type: "string", example: "it's" } } },
            },
          },
        },
        responses: ok(model("Response")),
      },
    },
    "/fetch": { get: { operationId: "fetch", responses: ok({ type: "array", items: model("My.Dto") }) } },
    "/form": {
      delete: {
        requestBody: {
          content: {
            "application/x-www-form-urlencoded": { schema: { type: "object", properties: { a: str } } },
          },
        },
        responses: {},
      },
    },
    "/refs": {
      post: {
        parameters: [
          { name: "kind", in: "query", schema: model("Kind") },
          { name: "X-Num", in: "header", required: true, schema: { type: "integer" } },
          { name: "X-Opt", in: "header", schema: str },
          { name: "X-Opt-Num", in: "header", schema: { type: "integer" } },
        ],
        requestBody: { content: { "application/json": { schema: model("My.Dto") } } },
        responses: ok(model("My.Dto")),
      },
    },
  },
  components: {
    schemas: {
      "My.Dto": {
        type: "object",
        description: "ends */ here",
        properties: {
          ab: { ...model("A-B"), description: "x */ y" },
          it: { type: "string", example: "it's" },
        },
      },
      "A-B": str,
      AB: { type: "integer" },
      string: { type: "object", properties: { v: str } },
      사용자: { type: "object", properties: { s: model("string") } },
      Response: { type: "object", properties: { user: model("사용자") } },
      Own: {
        allOf: [model("My.Dto")],
        oneOf: [
          { type: "object", properties: { x: str } },
          { type: "object", properties: { y: str } },
        ],
        required: ["own"],
        properties: { own: { type: "integer" } },
      },
      Kind: { const: "x|y" },
      Kinds: { type: "array", items: { const: "x|y" } },
      Pair: { type: "array", prefixItems: [str, model("AB")] },
    },
  },
} as unknown as OpenApiSpec;
const TRICKY_PATH = "/it's/{body}/{a-b}/{a_b}/{ids}/{res}";
const TRICKY: [string, string][] = [
  [TRICKY_PATH, "DELETE"],
  ["/fetch", "GET"],
  ["/form", "DELETE"],
  ["/refs", "POST"],
];
const trickyAt = (p: string, m: string) => endpointDetail(tricky, p, m)!;

test("model names become valid type names that are used once", () => {
  const ts = genTsForModel(tricky, "My.Dto");
  assert.match(ts, /export interface MyDto \{/);
  assert.match(ts, /ab\?: _AB;/);
  assert.match(ts, /export type _AB = string;/);
  assert.match(genTsForModel(tricky, "AB"), /export type AB = number;/);
  assert.match(genTsForModel(tricky, "사용자"), /export interface 사용자 \{\s*s\?: _string;/);
});

test("text of the spec stays inside its comment", () => {
  const ts = genTsForModel(tricky, "My.Dto");
  assert.ok(ts.includes("/** ends *\\/ here */"));
  assert.ok(ts.includes("/** x *\\/ y */"));
  assert.match(
    genFetchClient(tricky, trickyAt(TRICKY_PATH, "DELETE"), "https://h.example"),
    /— {2}first line process\.exit\(1\) last$/m
  );
});

test("own properties next to allOf/oneOf are kept; const and prefixItems have a type", () => {
  assert.match(
    genTsForModel(tricky, "Own"),
    /export type Own = \{\s*own: number;\s*\} & MyDto & \(\{\s*x\?: string;\s*\} \| \{\s*y\?: string;\s*\}\);/
  );
  assert.match(genTsForModel(tricky, "Kind"), /export type Kind = "x\|y";/);
  assert.match(genTsForModel(tricky, "Kinds"), /export type Kinds = "x\|y"\[\];/);
  assert.match(
    genTsForModel(tricky, "Pair"),
    /export type Pair = \[string, AB\];[\s\S]*export type AB = number;/
  );
});

test("a model named Response does not clash with the response type", () => {
  const ts = genTsForEndpoint(tricky, trickyAt(TRICKY_PATH, "DELETE"));
  assert.match(ts, /export interface Response \{/);
  assert.match(ts, /^type _Response = Response;$/m);
});

test("fetch and axios clients send what the operation describes", async () => {
  const d = trickyAt(TRICKY_PATH, "DELETE");
  // Arguments: _body, aB, _aB, _res, ids (the order of the parameters), cookies, body
  const args = ["a/b", "x y", "z", "?", ["p/q", "r"], { sid: "s;1" }, { it: "v" }];
  for (const gen of [genFetchClient, genAxiosClient]) {
    const { sent } = await callClient(gen(tricky, d, "https://h.example"), "_delete", args);
    assert.equal(sent.method, "DELETE");
    assert.equal(sent.url, "https://h.example/it's/a%2Fb/x%20y/z/p%2Fq,r/%3F");
    assert.equal(sent.body, '{"it":"v"}');
    assert.equal(sent.headers.Cookie, "sid=s%3B1");
  }
});

test("clients define the models of the body and the parameters once; headers are strings, unset ones left out", async () => {
  const d = trickyAt("/refs", "POST");
  for (const code of [
    genFetchClient(tricky, d, "https://h.example"),
    genAxiosClient(tricky, d, "https://h"),
  ]) {
    assert.equal(code.match(/export interface MyDto /g)?.length, 1);
    assert.match(code, /export type Kind = /);
  }
  const headersFor = async (headers: object) => {
    const code = genFetchClient(tricky, d, "https://h.example");
    return (await callClient(code, "postRefs", [{}, headers, {}])).sent.headers;
  };
  assert.deepEqual(await headersFor({ "X-Num": 0 }), { "Content-Type": "application/json", "X-Num": "0" });
  assert.deepEqual(await headersFor({ "X-Num": 1, "X-Opt": "a", "X-Opt-Num": 2 }), {
    "Content-Type": "application/json",
    "X-Num": "1",
    "X-Opt": "a",
    "X-Opt-Num": "2",
  });
});

// ---------------- cURL ----------------

test("cURL: quotes survive the shell, the JSON body is valid, cookies are sent", () => {
  const args = curlArgs(genCurl(tricky, trickyAt(TRICKY_PATH, "DELETE"), "https://h.example"));
  assert.deepEqual(args.slice(0, 5), [
    "-X",
    "DELETE",
    "https://h.example/it's/<body>/<a-b>/<a_b>/<ids>/<res>",
    "-b",
    "sid=<sid>; n=<n>",
  ]);
  assert.deepEqual(JSON.parse(args[args.indexOf("-d") + 1]), { ab: "string", it: "it's" });
});

test("cURL: the JSON body is an example of the schema; models that contain themselves end", () => {
  const branch = (i: number) => ({ type: "object", properties: { l: model(`N${i}`), r: model(`N${i}`) } });
  const s = {
    openapi: "3.1.0",
    paths: {
      "/a": { post: { requestBody: { content: { "application/json": { schema: model("Root") } } } } },
    },
    components: {
      schemas: {
        Root: {
          allOf: [{ type: "object", properties: { a: { type: ["integer", "null"] } } }],
          properties: {
            self: model("Root"),
            day: { type: "string", format: "date" },
            kind: { const: "K" },
            status: { type: "string", enum: ["A", "B"] },
            yes: { type: "boolean" },
            list: { type: "array", items: str },
            pair: { type: "array", prefixItems: [str, { type: "integer" }] },
            one: { oneOf: [{ type: "integer" }, str] },
          },
        },
      },
    },
  } as any;
  const bodyOf = () => {
    const args = curlArgs(genCurl(s, endpointDetail(s, "/a", "POST")!, "https://h.example"));
    return JSON.parse(args[args.indexOf("-d") + 1]);
  };
  assert.deepEqual(bodyOf(), {
    a: 0,
    self: {},
    day: "1970-01-01",
    kind: "K",
    status: "A",
    yes: true,
    list: ["string"],
    pair: ["string", 0],
    one: 0,
  });
  // 2^60 values without a limit
  for (let i = 0; i < 60; i++) s.components.schemas[`N${i}`] = branch(i + 1);
  s.components.schemas.Root = model("N0");
  assert.ok(bodyOf().l);
});

// A spec with one operation, POST /a.
const single = (operation: object, schemas: object = {}, rest: object = {}) =>
  ({ openapi: "3.1.0", paths: { "/a": { post: operation } }, components: { schemas }, ...rest }) as any;
const jsonBody = (media: object) => ({ requestBody: { content: { "application/json": media } } });
const curlOf = (s: any) => genCurl(s, endpointDetail(s, "/a", "POST")!, "https://h.example");
const curlBody = (s: any) => {
  const args = curlArgs(curlOf(s));
  return JSON.parse(args[args.indexOf("-d") + 1]);
};

test("cURL: the example of the media type comes before the schema's", () => {
  const schema = { type: "string" };
  const cases: [object, unknown][] = [
    [{ schema, example: { from: "media" } }, { from: "media" }],
    [{ schema, example: null }, null],
    [{ schema, examples: { x: { value: 3 }, y: { value: 2 } }, example: 4 }, 3],
    [{ schema, examples: { x: { $ref: "#/components/examples/E" } } }, { via: "ref" }],
  ];
  for (const [media, expected] of cases) {
    const s = single(jsonBody(media));
    s.components.examples = { E: { value: { via: "ref" } } };
    assert.deepEqual(curlBody(s), expected);
  }
});

test("cURL: the example keeps the schema's limits, like Swagger UI's", () => {
  const properties = {
    minL: { type: "string", minLength: 8 },
    maxL: { type: "string", maxLength: 3 },
    host: { type: "string", format: "hostname" },
    max: { type: "integer", maximum: -3 },
    exMin: { type: "integer", exclusiveMinimum: 5 },
    exMin30: { type: "integer", minimum: 5, exclusiveMinimum: true },
    range: { type: "integer", minimum: -9, maximum: -2 },
    mult: { type: "integer", multipleOf: 5, minimum: 3 },
    minI: { type: "array", items: str, minItems: 3 },
    noType: { items: { type: "integer" } },
    more: { type: "object", properties: { z: str }, additionalProperties: { type: "integer" } },
    free: { additionalProperties: true },
    ro: { type: "string", readOnly: true },
  };
  assert.deepEqual(curlBody(single(jsonBody({ schema: { type: "object", properties } }))), {
    minL: "stringst",
    maxL: "str",
    host: "example.com",
    max: -3,
    exMin: 6,
    exMin30: 6,
    range: -9,
    mult: 5,
    minI: ["string", "string", "string"],
    noType: [0],
    more: { z: "string", additionalProp1: 0, additionalProp2: 0, additionalProp3: 0 },
    free: { additionalProp1: {} },
  });
});

test("cURL: the example fits into one command-line argument, whatever the models link to", () => {
  const n = 1000;
  const web: Record<string, object> = {};
  const chain: Record<string, object> = {};
  for (let i = 0; i < n; i++) {
    const to = (a: number, b: number) => model(`E${(i * a + b) % n}`);
    web[`E${i}`] = { properties: { id: str, a: to(7, 1), b: to(3, 2), c: { items: to(5, 3) } } };
  }
  for (let i = 0; i < 20_000; i++) chain[`E${i}`] = { properties: { next: model(`E${i + 1}`) } };
  const huge = { E0: { type: "array", items: str, minItems: 1e9 } };
  for (const schemas of [web, chain, huge]) {
    const s = single(jsonBody({ schema: model("E0") }), schemas);
    assert.ok(Buffer.byteLength(curlOf(s)) < 32 * 4096 + 200, `${curlOf(s).length}`);
    curlBody(s);
  }
  assert.equal(typeof curlBody(single(jsonBody({ schema: model("E0") }), web)).a.b.id, "string");
});

test("values of the wrong type in the spec do not stop the code from being copied", () => {
  assert.match(
    genTsForModel(single({}, { A: { description: 404, type: "string" } }), "A"),
    /\/\*\* 404 \*\//
  );
  const s = single({ security: [null, { k: [] }] });
  s.components.securitySchemes = { k: { type: "apiKey", in: "header", name: "X-Key" } };
  assert.match(curlOf(s), /X-Key/);
  s.paths["/a"].post.security = "k";
  assert.match(curlOf(s), /X-Key/); // as without `security`: the first scheme
});

test("template literal syntax in a path or server is sent as text, not run", async () => {
  const path = "/a${globalThis.PWN=1}/`${globalThis.PWN=2}`/\\{id}";
  const s = {
    openapi: "3.0.0",
    servers: [{ url: "/v1/${globalThis.PWN=3}`" }],
    paths: {
      [path]: { get: { operationId: "x", parameters: [{ name: "id", in: "path", schema: str }] } },
    },
  } as any;
  const code = genFetchClient(s, endpointDetail(s, path, "GET")!, "file:///openapi.json");
  const { sent } = await callClient(code, "x", ["7"]);
  assert.equal((globalThis as any).PWN, undefined);
  assert.equal(sent.url, "/v1/${globalThis.PWN=3}`/a${globalThis.PWN=1}/`${globalThis.PWN=2}`/\\7");
});

test("cURL: the name of a multipart field cannot make curl upload another file", () => {
  const properties = {
    "a=@/etc/passwd;type=x": { type: "string", format: "binary" },
    "b=@/etc/passwd;type=x": str,
  };
  const multipart = { "multipart/form-data": { schema: { type: "object", properties } } };
  assert.deepEqual(curlArgs(curlOf(single({ requestBody: { content: multipart } }))).slice(3), [
    "-F",
    "a%3D@/etc/passwd;type%3Dx=@<a=@/etc/passwd;type=x>",
    "--form-string",
    "b=@/etc/passwd;type=x=<b=@/etc/passwd;type=x>",
  ]);
});

test("a header that is null is left out", async () => {
  const nullable = { type: ["string", "null"] };
  const s = single({
    operationId: "x",
    parameters: [
      { name: "X-O", in: "header", schema: nullable },
      { name: "X-R", in: "header", required: true, schema: nullable },
    ],
  });
  const code = genFetchClient(s, endpointDetail(s, "/a", "POST")!, "https://h.example");
  const headersFor = async (headers: object) => (await callClient(code, "x", [headers])).sent.headers;
  assert.deepEqual(await headersFor({ "X-O": null, "X-R": null }), {});
  assert.deepEqual(await headersFor({ "X-O": "a", "X-R": "b" }), { "X-O": "a", "X-R": "b" });
});

test("very long whitespace and thousands of equal model names do not take long", () => {
  const started = Date.now();
  const s = single({ summary: `a${" ".repeat(200_000)}b` });
  genFetchClient(s, endpointDetail(s, "/a", "POST")!, "https://h.example");
  const same = Object.fromEntries([...Array(5000)].map((_, i) => [`A${".".repeat(i)}`, str]));
  assert.match(genTsForModel(single({}, same), "A..."), /export type _A3 = string;/);
  assert.ok(Date.now() - started < 2000, `${Date.now() - started} ms`);
});

test("cURL: authentication follows the security schemes", () => {
  const s = {
    openapi: "3.0.3",
    security: [{ key: [] }],
    components: {
      securitySchemes: {
        bearer: { type: "http", scheme: "bearer" },
        basic: { type: "http", scheme: "basic" },
        key: { type: "apiKey", in: "header", name: "X-Key" },
        inQuery: { type: "apiKey", in: "query", name: "k" },
        inCookie: { type: "apiKey", in: "cookie", name: "c" },
      },
    },
    paths: {
      "/a": {
        get: {},
        put: { security: [] },
        post: { security: [{}, { bearer: [] }] },
        patch: { security: [{ inQuery: [], inCookie: [] }] },
        delete: { security: [{ basic: [] }] },
      },
    },
  } as unknown as OpenApiSpec;
  const args = (sp: OpenApiSpec, m: string) =>
    curlArgs(genCurl(sp, endpointDetail(sp, "/a", m)!, "https://h.example")).slice(2);
  const url = "https://h.example/a";
  assert.deepEqual(args(s, "GET"), [url, "-H", "X-Key: <X-Key>"]);
  assert.deepEqual(args(s, "PUT"), [url]);
  assert.deepEqual(args(s, "POST"), [url, "-H", "Authorization: Bearer <token>"]);
  assert.deepEqual(args(s, "PATCH"), [`${url}?k=<k>`, "-b", "c=<c>"]);
  assert.deepEqual(args(s, "DELETE"), [url, "-u", "<username>:<password>"]);
  // Schemes but no `security` at all: the first scheme.
  assert.deepEqual(args({ ...s, security: undefined }, "GET"), [url, "-H", "Authorization: Bearer <token>"]);
});

test("a local spec file without an absolute server: relative URLs in code, <server> in cURL", () => {
  const s = { openapi: "3.0.3", paths: { "/a": { get: { responses: {} } } } } as OpenApiSpec;
  const d = endpointDetail(s, "/a", "GET")!;
  const file = "file:///dir/openapi.json";
  assert.match(genFetchClient(s, d, file), /await fetch\(`\/a`/);
  assert.equal(genCurl(s, d, file), "curl -X GET '<server>/a'");
  const withServer = { ...s, servers: [{ url: "/api" }] };
  assert.match(genAxiosClient(withServer, d, file), /axios\.get<void>\(`\/api\/a`\)/);
  assert.equal(genCurl(withServer, d, file), "curl -X GET '<server>/api/a'");
});

test("generated TS, fetch and axios code compiles with tsc --noEmit", () => {
  const files: Record<string, string> = {};
  const add = (name: string, s: OpenApiSpec, operations: [string, string][]) => {
    operations.forEach(([p, m], i) => {
      const d = endpointDetail(s, p, m)!;
      files[`${name}-ts${i}.ts`] = genTsForEndpoint(s, d) + "\nexport {};\n";
      files[`${name}-fetch${i}.ts`] = genFetchClient(s, d, "https://h.example/docs");
      files[`${name}-axios${i}.ts`] = genAxiosClient(s, d, "https://h.example/docs");
    });
    Object.keys(s.components!.schemas!).forEach((m, i) => {
      files[`${name}-model${i}.ts`] = genTsForModel(s, m);
    });
  };
  add("plain", spec, [
    ["/users/{user-id}", "GET"],
    ["/items", "POST"],
    ["/upload", "POST"],
    ["/login", "POST"],
  ]);
  add("tricky", tricky, TRICKY);
  assert.equal(compileErrors(files), "");
});
