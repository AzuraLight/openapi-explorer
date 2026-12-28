// What the generated clients and cURL commands send, and whether the clients compile, for specs that are
// unusual, incomplete or wrong.
import { test } from "node:test";
import assert from "node:assert/strict";
import { callClient, compileErrors, curlArgs } from "../../test/helpers/generated";
import { endpointDetail } from "../spec/model";
import { genAxiosClient, genFetchClient } from "./genClient";
import { genCurl } from "./genCurl";
import { genTsForEndpoint, genTsForModel } from "./genTypes";

const HOST = "https://h.example";
const str = { type: "string" };
const int = { type: "integer" };
const list = { type: "array", items: str };
const model = (n: string) => ({ $ref: `#/components/schemas/${n}` });
const param = (name: string, where: string, schema: object | undefined = str, more: object = {}) => ({
  name,
  in: where,
  required: where === "path",
  schema,
  ...more,
});
const content = (type: string, schema?: object) => ({ content: { [type]: { schema } } });
const json = (schema: object) => content("application/json", schema);

interface Options {
  schemas?: object;
  method?: string;
  path?: string;
  item?: object; // next to the operation in its Path Item
  spec?: object;
}
// Every operation given here is also compiled, by the last test.
const operations: { s: any; path: string; method: string }[] = [];
function operation(op: object, { schemas = {}, method = "post", path = "/a", item, spec }: Options = {}) {
  const s: any = {
    openapi: "3.1.0",
    paths: { [path]: { ...item, [method]: { operationId: "x", ...op } } },
    components: { schemas },
    ...spec,
  };
  const at = { s, path, method: method.toUpperCase() };
  operations.push(at);
  return at;
}
type At = (typeof operations)[number];
const detailOf = ({ s, path, method }: At) => endpointDetail(s, path, method)!;
const fetchCode = (at: At) => genFetchClient(at.s, detailOf(at), HOST);
const axiosCode = (at: At) => genAxiosClient(at.s, detailOf(at), HOST);
const curl = (at: At) => curlArgs(genCurl(at.s, detailOf(at), HOST));

// Both clients, called with the same arguments.
async function both(at: At, args: unknown[], answer?: Parameters<typeof callClient>[3]) {
  return Promise.all([fetchCode(at), axiosCode(at)].map((code) => callClient(code, "x", args, answer)));
}
async function sentUrls(at: At, ...args: unknown[]) {
  const [a, b] = await both(at, args);
  assert.equal(a.sent.url, b.sent.url);
  return a.sent.url.replace(HOST, "");
}
const swagger2 = (parameters: object[], more: object = {}) =>
  operation({ parameters, ...more }, { spec: { swagger: "2.0", openapi: undefined, host: "h.example" } });

// ---------------- query ----------------

test("query: arrays and objects are sent in the style the parameter describes", async () => {
  const obj = { type: "object", properties: { R: int, G: int } };
  const cases: [object, object, unknown, string][] = [
    [list, {}, ["a", "b"], "c=a&c=b"],
    [list, { explode: false }, ["a", "b"], "c=a%2Cb"],
    [list, { style: "spaceDelimited" }, ["a", "b"], "c=a+b"],
    [list, { style: "pipeDelimited", explode: false }, ["a", "b"], "c=a%7Cb"],
    [obj, {}, { R: 1, G: 2 }, "R=1&G=2"],
    [obj, { explode: false }, { R: 1, G: 2 }, "c=R%2C1%2CG%2C2"],
    [obj, { style: "deepObject", explode: true }, { R: 1, G: 2 }, "c%5BR%5D=1&c%5BG%5D=2"],
    [model("Obj"), {}, { R: 1 }, "R=1"],
    [{ ...list, type: ["array", "null"] }, { explode: false }, null, ""],
  ];
  for (const [schema, how, value, expected] of cases) {
    const at = operation({ parameters: [param("c", "query", schema, how)] }, { schemas: { Obj: obj } });
    assert.equal(await sentUrls(at, { c: value }), `/a?${expected}`, JSON.stringify(how));
    assert.equal(await sentUrls(at, {}), "/a?");
  }
  const asJson = { name: "c", in: "query", ...json(obj) };
  assert.equal(
    await sentUrls(operation({ parameters: [asJson] }), { c: { R: 1 } }),
    "/a?c=%7B%22R%22%3A1%7D"
  );
  const plain = operation({ parameters: [param("p", "query"), param("n", "query", int)] });
  assert.equal(await sentUrls(plain, { p: "a b", n: undefined }), "/a?p=a+b");
  assert.match(axiosCode(plain), /params: query,/);
});

test("query: Swagger 2 collectionFormat, csv when it is not given", async () => {
  const cases = { "": "a%2Cb", csv: "a%2Cb", ssv: "a+b", tsv: "a%09b", pipes: "a%7Cb", multi: "a&c=b" };
  for (const [format, expected] of Object.entries(cases)) {
    const collectionFormat = format || undefined;
    const inQuery = swagger2([{ name: "c", in: "query", ...list, collectionFormat }]);
    assert.equal(await sentUrls(inQuery, { c: ["a", "b"] }), `/a?c=${expected}`);
    const inForm = swagger2([{ name: "c", in: "formData", ...list, collectionFormat }]);
    for (const { sent } of await both(inForm, [{ c: ["a", "b"] }]))
      assert.equal(String(sent.body), `c=${expected}`);
  }
});

// ---------------- bodies ----------------

test("JSON bodies: the declared type is sent, and values that are not objects stay JSON", async () => {
  const cases: [string, object, unknown, string][] = [
    ["application/json", { type: "object", properties: { a: int } }, { a: 1 }, '{"a":1}'],
    ["application/vnd.x+json", { type: "object", properties: { a: int } }, { a: 1 }, '{"a":1}'],
    ["application/json", str, "123", '"123"'],
    ["application/json", int, 5, "5"],
  ];
  for (const [type, schema, value, body] of cases) {
    for (const { sent } of await both(operation({ requestBody: content(type, schema) }), [value])) {
      assert.equal(sent.body, body);
      assert.equal(sent.headers["Content-Type"], type);
    }
  }
});

test("text and file bodies are sent as they are", async () => {
  const text = operation({ requestBody: content("text/plain", str) });
  const xml = operation({
    requestBody: content("application/xml", { type: "object", properties: { a: str } }),
  });
  const file = operation({ requestBody: content("application/octet-stream", {}) });
  const image = operation({ requestBody: content("application/x-img", { ...str, format: "binary" }) });
  const blob = new Blob(["b"]);
  for (const [at, value, type] of [
    [text, "hi", "text/plain"],
    [xml, "<a/>", "application/xml"],
    [file, blob, "application/octet-stream"],
    [image, blob, "application/x-img"],
  ] as [At, unknown, string][]) {
    for (const { sent } of await both(at, [value])) {
      assert.equal(sent.body, value);
      assert.equal(sent.headers["Content-Type"], type);
    }
  }
  assert.deepEqual(curl(text).slice(3), ["-H", "Content-Type: text/plain", "--data-raw", "string"]);
  assert.deepEqual(curl(xml).slice(5), ["--data-raw", "<body>"]);
  assert.deepEqual(curl(file).slice(5), ["--data-binary", "@<file>"]);
  // JSON is preferred where the operation takes both.
  const consumes = ["application/xml", "application/json"];
  const either = swagger2([{ name: "b", in: "body", schema: model("P") }], { consumes });
  for (const { sent } of await both(either, [{ a: 1 }])) assert.equal(sent.body, '{"a":1}');
});

test("multipart: files and lists of files are uploaded, objects are JSON; allOf and $ref to $ref are followed", async () => {
  const binary = { ...str, format: "binary" };
  const schemas = {
    Alias: model("Form"),
    Form: { allOf: [model("Base"), { type: "object", properties: { note: str, meta: model("Meta") } }] },
    Base: {
      type: "object",
      properties: { file: binary, files: { type: "array", items: binary }, raw: { ...str, format: "byte" } },
    },
    Meta: { type: "object", properties: { a: int } },
  };
  const at = operation({ requestBody: content("multipart/form-data", model("Alias")) }, { schemas });
  const file = new Blob(["f"]);
  const body = { file, files: [file, file], raw: file, note: "n", meta: { a: 1 } };
  for (const { sent } of await both(at, [body])) {
    const form: FormData = sent.body;
    assert.equal(sent.headers["Content-Type"], undefined);
    const files = [...form.getAll("files"), form.get("file")] as File[];
    assert.deepEqual(await Promise.all(files.map((f) => f.text())), ["f", "f", "f"]);
    assert.equal(form.get("note"), "n");
    const meta = form.get("meta") as File;
    assert.equal(meta.type, "application/json");
    assert.equal(await meta.text(), '{"a":1}');
  }
  assert.match(fetchCode(at), /file\?: Blob;\s*files\?: Blob\[\];\s*raw\?: Blob;/);
  assert.deepEqual(curl(at).slice(3), [
    ...["-F", "file=@<file>", "-F", "files=@<files>", "-F", "raw=@<raw>"],
    ...["--form-string", "note=<note>", "--form-string", "meta=<meta>"],
  ]);
});

test("a form without a schema takes any fields; a nullable one may be null", async () => {
  const type = "application/x-www-form-urlencoded";
  const free = operation({ requestBody: content(type) });
  for (const { sent } of await both(free, [{ a: 1, b: undefined }])) assert.equal(String(sent.body), "a=1");
  const nullable = operation({
    requestBody: content(type, { type: ["object", "null"], properties: { a: str } }),
  });
  for (const { sent } of await both(nullable, [null])) assert.equal(String(sent.body), "");
  operation({ requestBody: content("multipart/form-data") });
});

test("GET and HEAD: fetch sends no body, cURL asks for the headers", async () => {
  const requestBody = json({ type: "object", properties: { a: str } });
  const get = operation({ requestBody }, { method: "get" });
  const [viaFetch, viaAxios] = await both(get, [{ a: "b" }]);
  assert.equal(viaFetch.sent.body, undefined);
  assert.equal(viaAxios.sent.body, '{"a":"b"}');
  const head = operation({ requestBody, responses: { 200: json(str) } }, { method: "head" });
  for (const { sent, result } of await both(head, [], { body: "" })) {
    assert.equal(sent.body, undefined);
    assert.ok(!result);
  }
  assert.deepEqual(curl(head), ["-I", `${HOST}/a`]);
});

// ---------------- responses ----------------

test("responses are read as what they are", async () => {
  const answered = async (responses: object, answer?: Parameters<typeof callClient>[3], more?: object) => {
    const at = operation({ responses, ...more });
    const [a, b] = await both(at, [], answer);
    return [a.result, b.result, genTsForEndpoint(at.s, detailOf(at)).split("type Response = ")[1]];
  };
  assert.deepEqual(await answered({ 200: content("text/plain", str) }, { body: "123" }), [
    "123",
    "123",
    "string;",
  ]);
  const [f, a, type] = await answered({ 200: content("application/pdf", {}) }, { body: "pdf" });
  assert.deepEqual([await f.text(), await a.text(), type], ["pdf", "pdf", "Blob;"]);
  assert.deepEqual(await answered({ 200: json(int) }, { body: "5" }), [5, 5, "number;"]);
  assert.deepEqual(await answered({ 200: json(int), 204: {} }, { status: 204 }), [
    undefined,
    undefined,
    "number;",
  ]);
  assert.equal((await answered({ 204: json(int) }, { status: 204 }))[2], "void;");
  assert.equal((await answered({ 200: null }, { body: "" }))[2], "void;");
  // JSON is preferred where the operation answers in both.
  const xmlFirst = { "application/xml": { schema: int }, "application/json": { schema: int } };
  assert.equal((await answered({ 200: { content: xmlFirst } }, { body: "5" }))[2], "number;");
});

// ---------------- servers, paths, headers ----------------

test("the servers of an operation or its path come before the spec's", () => {
  const servers = (url: string) => ({ servers: [{ url }] });
  const spec = servers("https://spec");
  const urlOf = (op: object, item: object) => curl(operation(op, { item, spec }))[2];
  assert.equal(urlOf(servers("https://op"), servers("https://path")), "https://op/a");
  assert.equal(urlOf({}, servers("https://path")), "https://path/a");
  assert.equal(urlOf({ servers: [] }, {}), "https://spec/a");
  const port = { servers: [{ url: "https://x:{port}", variables: { port: { default: 8443 } } }] };
  assert.equal(curl(operation({}, { spec: port }))[2], "https://x:8443/a");
  const noSlash = { swagger: "2.0", openapi: undefined, host: "h", basePath: "v1" };
  assert.equal(curl(operation({}, { spec: noSlash }))[2], "https://h/v1/a");
  const at = operation({}, { spec: servers("api") });
  assert.equal(genCurl(at.s, detailOf(at), "file:///d/o.json"), "curl -X POST '<server>/api/a'");
});

test("path arguments have names of their own, and are encoded by type", async () => {
  const pathOf = (names: string[]) => `/${names.map((n) => `{${n}}`).join("/")}`;
  const at = (names: string[], more: object = {}, extra: object[] = []) =>
    operation(
      { parameters: [...names.map((n) => param(n, "path")), ...extra], ...more },
      { path: pathOf(names) }
    );
  const form = { requestBody: content("application/x-www-form-urlencoded", { properties: { a: str } }) };
  assert.equal(await sentUrls(at(["qs"], {}, [param("q", "query")]), "1", { q: "2" }), "/1?q=2");
  assert.equal(await sentUrls(at(["headers"], {}, [param("X-H", "header")]), "1", {}), "/1");
  assert.equal(await sentUrls(at(["cookie"], {}, [param("c", "cookie")]), "1", {}), "/1");
  assert.equal(await sentUrls(at(["form"], form), "1", {}), "/1");
  assert.equal(await sentUrls(at(["arguments"]), "1"), "/1");
  assert.equal(await sentUrls(at(["a-b", "a_b", "a.b"]), "1", "2", "3"), "/1/2/3");

  const typed = (schema: object, schemas: object = {}) =>
    operation({ parameters: [param("v", "path", schema)] }, { path: "/{v}/x/{v}", schemas });
  assert.equal(await sentUrls(typed(model("Ids"), { Ids: list }), ["a/b", "c"]), "/a%2Fb,c/x/a%2Fb,c");
  assert.equal(await sentUrls(typed({ ...list, nullable: true }), ["a", "b"]), "/a%2Cb/x/a%2Cb");
  assert.equal(await sentUrls(typed({ ...str, nullable: true }), "a/b"), "/a%2Fb/x/a%2Fb");
  assert.equal(curl(typed(str))[2], `${HOST}/<v>/x/<v>`);
  const dollars = operation({ parameters: [param("$$id", "path")] }, { path: "/{$$id}" });
  assert.equal(curl(dollars)[2], `${HOST}/<$$id>`);
});

test("function names keep letters of any language", () => {
  assert.match(fetchCode({ ...operation({ operationId: "사용자_조회" }) }), /function 사용자조회\(/);
});

test("the body's own Content-Type is the only one; unnamed parameters are left out; unset cookies too", async () => {
  const parameters = [
    param("content-type", "header"),
    { in: "header", schema: str },
    null,
    param("c", "cookie"),
  ];
  const at = operation({ parameters, requestBody: json(str) });
  for (const { sent } of await both(at, [{ c: undefined }, "v"]))
    assert.deepEqual(sent.headers, { "Content-Type": "application/json" });
  for (const { sent } of await both(at, [{ c: "a;b" }, "v"])) assert.equal(sent.headers.Cookie, "c=a%3Bb");
  assert.equal(curl(at).filter((a) => /content-type/i.test(a)).length, 1);
});

test("models used only by a header or a cookie are defined", () => {
  const schemas = { Kind: { enum: ["a", "b"] }, Mode: { enum: ["m"] } };
  const parameters = [param("X-K", "header", model("Kind")), param("m", "cookie", model("Mode"))];
  const code = fetchCode(operation({ parameters }, { schemas }));
  assert.match(code, /export type Kind = "a" \| "b";/);
  assert.match(code, /export type Mode = "m";/);
});

// ---------------- cURL ----------------

test("cURL: authentication by scheme", () => {
  const withAuth = (security: object[], securitySchemes: object) => {
    const at = operation({ security });
    at.s.components.securitySchemes = securitySchemes;
    return curl(at).slice(3);
  };
  const http = (scheme: string) => ({ type: "http", scheme });
  const user = "<username>:<password>";
  const cases: [object, string[]][] = [
    [http("Basic"), ["-u", user]],
    [http("Digest"), ["--digest", "-u", user]],
    [http("Bearer"), ["-H", "Authorization: Bearer <token>"]],
    [http("HOBA"), ["-H", "Authorization: HOBA <credentials>"]],
    [{ type: "mutualTLS" }, ["--cert", "<client certificate>"]],
    [{ $ref: "#/components/securitySchemes/real" }, ["-H", "X-K: <X-K>"]],
  ];
  const real = { type: "apiKey", in: "header", name: "X-K" };
  for (const [s, args] of cases) assert.deepEqual(withAuth([{ s: [] }], { s, real }), args);
  const two = { a: http("bearer"), b: { type: "oauth2" } };
  assert.deepEqual(withAuth([{ a: [], b: [] }], two), ["-H", "Authorization: Bearer <token>"]);
  assert.deepEqual(withAuth([{ gone: [] }], {}), ["-H", "Authorization: Bearer <token>"]);
  const basic2 = swagger2([], { security: [{ b: [] }] });
  basic2.s.securityDefinitions = { b: { type: "basic" } };
  basic2.s.components = undefined;
  assert.deepEqual(curl(basic2).slice(3), ["-u", user]);
});

test("cURL: values the example takes from the schema", () => {
  const example = (schema: object) => {
    const M = { type: "object", properties: { v: str } };
    const args = curl(operation({ requestBody: json(schema) }, { schemas: { M } }));
    return JSON.parse(args[args.indexOf("-d") + 1]);
  };
  const cases: [object, unknown][] = [
    [{ properties: { x: model("M"), y: model("M") } }, { x: { v: "string" }, y: { v: "string" } }],
    [{ ...str, example: "" }, ""],
    [{ type: "boolean", example: false }, false],
    [{ type: "boolean", default: false }, false],
    [{ ...str, examples: ["only"] }, "only"],
    [{ allOf: [list] }, ["string"]],
    [
      { properties: { own: str }, oneOf: [model("M")] },
      { own: "string", v: "string" },
    ],
    [{ type: ["null", "string"] }, "string"],
    [model("M/properties/v"), "string"],
  ];
  for (const [schema, expected] of cases) assert.deepEqual(example(schema), expected);
});

// ---------------- types ----------------

test("schemas that are unusual or incomplete have a type like openapi-typescript's", () => {
  const schemas: Record<string, object> = {
    A: { type: "object", properties: { a: str } },
    B: { type: "object", properties: { b: str } },
    "A-B": str,
    "A.B": int,
    "1-a": str,
    "Page«U»": str,
    "x/y": str,
    Promise: str,
    Record: { type: "object", properties: { r: str } },
  };
  const typeOf = (schema: object) => {
    const at = operation({ responses: { 200: json(schema) } }, { schemas });
    return genTsForEndpoint(at.s, detailOf(at)).split("type Response = ")[1].replace(/\s+/g, " ");
  };
  const cases: [object, string][] = [
    [{ type: "array", items: { type: "object", nullable: true } }, "(Record<string, never> | null)[];"],
    [{ type: "array", items: { allOf: [model("A"), model("B")] } }, "(A & B)[];"],
    [{ type: "array", prefixItems: [str], items: int }, "[string];"],
    [{ prefixItems: [str] }, "unknown;"],
    [{ allOf: [model("A")], additionalProperties: int }, "{ [key: string]: number; } & A;"],
    [{ oneOf: [model("A")], anyOf: [model("B")] }, "A & B;"],
    [{ allOf: [] }, "unknown;"],
    [{ type: "object", const: { k: "v" }, properties: { k: str } }, '{"k":"v"};'],
    [{ enum: [] }, "never;"],
    [{ type: [] }, "never;"],
    [model("A-B"), "AB;"],
    [model("A.B"), "_AB;"],
    [model("1-a"), "_1A;"],
    [model("Page%C2%ABU%C2%BB"), "PageU;"],
    [model("x~1y"), "XY;"],
    [model("Promise"), "_Promise;"],
    [model("Record"), "_Record;"],
    [model("My.Gone"), "unknown;"],
    [model("A/properties/a"), "string;"],
    [{ type: "array", items: model("A/properties/a") }, "string[];"],
    [{ $ref: "other.json#/components/schemas/A" }, "unknown;"],
  ];
  for (const [schema, expected] of cases) assert.equal(typeOf(schema), expected, JSON.stringify(schema));
});

test("a $ref to a property is written out with the models it uses, also when it contains itself", () => {
  const schemas = {
    A: {
      type: "object",
      properties: { b: { type: "object", properties: { c: model("C"), b: model("A/properties/b") } } },
    },
    C: { type: "object", properties: { v: str } },
  };
  const at = operation({ responses: { 200: json(model("A/properties/b")) } }, { schemas });
  const code = genTsForEndpoint(at.s, detailOf(at));
  assert.match(code, /export interface C \{/);
  assert.match(code, /type Response = \{\s*c\?: C;\s*b\?: unknown;\s*\};/);
});

test("comments stay comments; a model named like the response type does not clash", () => {
  const code = fetchCode(operation({ summary: "a\u2028process.exit(1)" }));
  assert.match(code, /^\/\/ POST \/a {2}— {2}a process\.exit\(1\)$/m);
  assert.equal(genTsForModel({}, "x\nprocess.exit(1)"), "// x process.exit(1) (no definition)");
  const at = operation({ responses: { 200: json(model("Response.")) } }, { schemas: { "Response.": str } });
  assert.match(
    genTsForEndpoint(at.s, detailOf(at)),
    /export type Response = string;\s+type _Response = Response;/
  );
});

test("references to references are followed for parameters, bodies, responses and paths", async () => {
  const s = {
    openapi: "3.1.0",
    paths: { "/a": { $ref: "#/components/pathItems/P1" } },
    components: {
      pathItems: {
        P1: { $ref: "#/components/pathItems/P2" },
        P2: {
          post: {
            operationId: "x",
            parameters: [{ $ref: "#/components/parameters/Q1" }],
            requestBody: { $ref: "#/components/requestBodies/B1" },
            responses: { 200: { $ref: "#/components/responses/R1" } },
          },
        },
      },
      parameters: { Q1: { $ref: "#/components/parameters/Q2" }, Q2: param("q", "query") },
      requestBodies: { B1: { $ref: "#/components/requestBodies/B2" }, B2: json(str) },
      responses: { R1: { $ref: "#/components/responses/R2" }, R2: json(int) },
    },
  };
  const at = { s, path: "/a", method: "POST" };
  operations.push(at);
  assert.equal(await sentUrls(at, { q: "1" }, "b"), "/a?q=1");
  assert.match(genTsForEndpoint(s as any, detailOf(at)), /type Response = number;/);
  // A circle ends.
  s.components.parameters.Q2 = { $ref: "#/components/parameters/Q1" } as any;
  s.components.pathItems.P2 = { $ref: "#/components/pathItems/P1" } as any;
  assert.equal(endpointDetail(s as any, "/a", "POST"), null);
});

test("null fields in forms and models do not stop the code from being copied", () => {
  const schema = { type: "object", properties: { a: null, b: str } };
  const at = operation({ requestBody: content("multipart/form-data", schema) }, { schemas: { A: schema } });
  assert.deepEqual(curl(at).slice(3), ["--form-string", "a=<a>", "--form-string", "b=<b>"]);
  assert.match(genTsForModel(at.s, "A"), /a\?: unknown;/);
});

// ---------------- compiled ----------------

test("everything generated above compiles with tsc --noEmit --strict", () => {
  const files: Record<string, string> = {};
  operations.forEach((at, i) => {
    const d = detailOf(at);
    if (!d) return; // the circle above
    files[`ts${i}.ts`] = `${genTsForEndpoint(at.s, d)}\nexport {};\n`;
    files[`fetch${i}.ts`] = fetchCode(at);
    files[`axios${i}.ts`] = axiosCode(at);
  });
  assert.ok(operations.length > 80, `${operations.length}`);
  assert.equal(compileErrors(files), "");
});
