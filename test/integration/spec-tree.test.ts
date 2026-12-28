// Discovery below a service's path, what the tree and the search list, refresh, and shared loading.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import { fakeVscode, makeContext, shownSpec, startServer, waitFor, type Route } from "../helpers/harness";
import * as ext from "../../src/extension";
import { ensureSpec, forgetSpecs, specCache, storeSpec } from "../../src/spec/specStore";
import { redrawShown } from "../../src/swaggerUi/openOperation";

const json = (o: object): Route => {
  const body = JSON.stringify(o);
  return () => ({ body });
};
const html = (body: string): Route => {
  return () => ({ type: "text/html", body });
};
const op = (o: object = {}) => ({ responses: { "200": { description: "ok" } }, ...o });
const spec = (title: string, o: object = {}) => ({
  openapi: "3.1.0",
  info: { title, version: "1" },
  paths: { [`/${title}`]: { get: op({ tags: [title] }) } },
  ...o,
});
// Swagger UI's own index.html loads its settings from this script.
const UI_PAGE = html('<div id="swagger-ui"></div><script src="./swagger-initializer.js"></script>');

async function start(t: TestContext, routes: Record<string, Route>, apis: Record<string, string>) {
  const srv = await startServer(routes);
  t.after(() => srv.close());
  fakeVscode.__reset();
  const rec = fakeVscode.__rec;
  rec.config["swaggerViewer.specs"] = Object.entries(apis).map(([name, p]) => ({
    name,
    url: srv.origin + p,
  }));
  const { context } = makeContext();
  ext.activate(context);
  const children = (n?: any): Promise<any[]> => rec.treeProvider.getChildren(n);
  const labels = async (n?: any) => (await children(n)).map((c) => c.label);
  const child = async (n: any, label: string) => (await children(n)).find((c) => c.label === label);
  const hits = (p: string) => srv.requests.filter((r) => r.url === p).length;
  return { srv, rec, context, children, labels, child, hits };
}
const shownFocus = (rec: any) =>
  JSON.parse(rec.htmlSets[rec.htmlSets.length - 1].match(/const initialFocus = (.*?) \|\| /)![1]);

// #12
test("a UI page below a service's path loads that service's spec, not the origin's", async (t) => {
  const s = await start(
    t,
    {
      "/svc-a/swagger-ui/index.html": html("<html>swagger-ui</html>"),
      "/svc-a/v3/api-docs": json(spec("A")),
      "/v3/api-docs/swagger-config": json({ url: "/v3/api-docs" }),
      "/v3/api-docs": json(spec("ROOT")),
    },
    { a: "/svc-a/swagger-ui/index.html" }
  );
  const [root] = await s.children();
  assert.deepEqual(await s.labels(root), ["A"]);
});

test("the swagger-config named in swagger-initializer.js is used, wherever it is", async (t) => {
  const s = await start(
    t,
    {
      "/svc-a/swagger-ui/index.html": UI_PAGE,
      "/svc-a/swagger-ui/swagger-initializer.js": () => ({
        type: "text/javascript",
        body: `SwaggerUIBundle({ url: "https://petstore.swagger.io/v2/swagger.json", "configUrl" : "/custom/cfg" })`,
      }),
      "/custom/cfg": json({ url: "/custom/docs" }),
      "/custom/docs": json(spec("A")),
      "/v3/api-docs": json(spec("ROOT")),
    },
    { a: "/svc-a/swagger-ui/index.html" }
  );
  const [root] = await s.children();
  assert.deepEqual(await s.labels(root), ["A"]);
});

test("a service whose own spec cannot be read fails instead of showing the origin's spec", async (t) => {
  const s = await start(
    t,
    {
      "/svc-a/swagger-ui/index.html": UI_PAGE,
      "/svc-a/swagger-ui/swagger-initializer.js": () => ({
        type: "text/javascript",
        body: `"configUrl" : "/svc-a/v3/api-docs/swagger-config"`,
      }),
      "/svc-down/swagger-ui/index.html": () => ({ status: 503, body: "down" }),
      "/v3/api-docs": json(spec("ROOT")),
    },
    { a: "/svc-a/swagger-ui/index.html", down: "/svc-down/swagger-ui/index.html" }
  );
  for (const root of await s.children()) assert.deepEqual(await s.labels(root), ["Failed to load"]);
});

test("a UI page below a path still finds a spec served at the origin", async (t) => {
  const s = await start(
    t,
    {
      "/docs/swagger-ui/index.html": html("<html>swagger-ui</html>"),
      "/v3/api-docs": json(spec("ROOT")),
    },
    { a: "/docs/swagger-ui/index.html" }
  );
  const [root] = await s.children();
  assert.deepEqual(await s.labels(root), ["ROOT"]);
});

test("a docs page reached by a redirect finds its script next to the page it ended at", async (t) => {
  const srv = http.createServer((req, res) => {
    const pages: Record<string, string> = {
      "/svc/swagger-ui/index.html": '<script src="./swagger-initializer.js"></script>',
      "/svc/swagger-ui/swagger-initializer.js": 'SwaggerUIBundle({ url: "/hidden/spec" })',
      "/hidden/spec": JSON.stringify(spec("A")),
    };
    const body = pages[req.url!];
    if (req.url === "/docs") res.writeHead(302, { location: "/svc/swagger-ui/index.html" });
    else res.writeHead(body ? 200 : 404, { "content-type": "text/html" });
    res.end(body);
  });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  t.after(() => srv.close());
  const s = await start(t, {}, {});
  const url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}/docs`;
  s.rec.config["swaggerViewer.specs"] = [{ name: "a", url }];
  const [root] = await s.children();
  assert.deepEqual(await s.labels(root), ["A"]);
});

test("a springdoc group that does not exist any more fails instead of showing another group", async (t) => {
  const s = await start(
    t,
    {
      "/ui": html("swagger-ui"),
      "/v3/api-docs/swagger-config": json({
        urls: [
          { name: "a", url: "/v3/api-docs/a" },
          { name: "b", url: "/v3/api-docs/b" },
        ],
      }),
      "/v3/api-docs/a": json(spec("A")),
    },
    { x: "/ui" }
  );
  const [root] = await s.children();
  assert.deepEqual(await s.labels(await s.child(root, "a")), ["A"]);
  assert.deepEqual(await s.labels(await s.child(root, "b")), ["Failed to load"]);
});

// #13
const REFD = {
  components: { pathItems: { R: { get: op({ tags: ["t"], operationId: "viaRef" }) } } },
};
test("TRACE, $ref path items and webhooks are listed; a webhook opens in Swagger UI's Webhooks section", async (t) => {
  const s = await start(
    t,
    {
      "/api": json(
        spec("X", {
          ...REFD,
          paths: {
            "/a": { trace: op({ tags: ["t"] }) },
            "/r": { $ref: "#/components/pathItems/R" },
          },
          webhooks: { newPet: { post: op({ tags: ["t"] }) }, refd: { $ref: "#/components/pathItems/R" } },
        })
      ),
    },
    { x: "/api" }
  );
  const [root] = await s.children();
  assert.deepEqual(await s.labels(root), ["t", "Webhooks"]);
  assert.deepEqual(
    (await s.children(await s.child(root, "t"))).map((e) => [e.label, e.contextValue]),
    [
      ["TRACE /a", "endpointTrace"], // no "Copy as fetch / axios": neither can send TRACE
      ["GET /r", "endpoint"],
    ]
  );
  const hooks = await s.children(await s.child(root, "Webhooks"));
  assert.deepEqual(
    hooks.map((h) => [h.label, h.contextValue]),
    [
      ["POST newPet", "webhook"],
      ["GET refd", "webhook"],
    ]
  );
  await s.rec.commands["swaggerViewer.openOperation"](hooks[1]);
  assert.deepEqual(shownFocus(s.rec), {
    kind: "operation",
    tag: "webhooks",
    operationId: "viaRef",
    method: "GET",
    path: "refd",
  });
  assert.equal(shownSpec(s.rec).webhooks.refd.get.operationId, "viaRef");
});

test("tags that are not a list do not break the tree", async (t) => {
  const paths = { "/a": { get: op({ tags: "pets" }) }, "/b": { get: op({ tags: ["b"] }) } };
  const s = await start(t, { "/api": json(spec("X", { paths })) }, { x: "/api" });
  const [root] = await s.children();
  assert.deepEqual(await s.labels(root), ["Other", "b"]);
});

test("fields next to a path item's $ref are kept; which one wins depends on the version, as in Swagger UI", async (t) => {
  const own = (openapi: string) =>
    spec("X", {
      openapi,
      ...REFD,
      paths: {
        "/r": {
          $ref: "#/components/pathItems/R",
          parameters: [{ name: "q", in: "query" }],
          get: op({ tags: ["t"], operationId: "own" }),
          post: op({ tags: ["t"] }),
        },
      },
    });
  const s = await start(t, { "/31": json(own("3.1.0")), "/30": json(own("3.0.3")) }, { a: "/31", b: "/30" });
  const [v31, v30] = await s.children();
  for (const [root, id] of [
    [v31, "own"],
    [v30, "viaRef"],
  ]) {
    const eps = await s.children(await s.child(root, "t"));
    assert.deepEqual(eps.map((e) => e.label).sort(), ["GET /r", "POST /r"]);
    assert.equal(eps.find((e) => e.label === "GET /r")._operationId, id);
    await s.rec.commands["swaggerViewer.copyCurl"](eps[0]);
    assert.match(s.rec.clipboard, /\/r\?q=<q>'/);
  }
});

test("copying code for an endpoint behind a $ref path item works", async (t) => {
  const s = await start(
    t,
    { "/api": json(spec("X", { ...REFD, paths: { "/r": { $ref: "#/components/pathItems/R" } } })) },
    { x: "/api" }
  );
  const [root] = await s.children();
  const [get] = await s.children(await s.child(root, "t"));
  await s.rec.commands["swaggerViewer.copyCurl"](get);
  assert.match(s.rec.clipboard, /curl -X GET '.*\/r'/);
});

test("TRACE is not listed for Swagger 2.0, nor webhooks for OpenAPI 3.0", async (t) => {
  const paths = { "/a": { get: op({ tags: ["t"] }), trace: op({ tags: ["t"] }) } };
  const s = await start(
    t,
    {
      "/v2": json({ swagger: "2.0", info: { title: "2" }, paths }),
      "/v30": json(spec("3", { openapi: "3.0.3", paths, webhooks: { w: { post: op() } } })),
    },
    { two: "/v2", three: "/v30" }
  );
  const [two, three] = await s.children();
  assert.deepEqual(await s.labels(await s.child(two, "t")), ["GET /a"]);
  assert.deepEqual(await s.labels(three), ["t"]);
});

// #14
test("an endpoint with several tags is listed under each, opens in that section, and is found once by search", async (t) => {
  const s = await start(
    t,
    { "/api": json(spec("X", { paths: { "/a": { get: op({ tags: ["one", "two", "one"] }) } } })) },
    { x: "/api" }
  );
  const [root] = await s.children();
  assert.deepEqual(await s.labels(root), ["one", "two"]);
  assert.deepEqual(await s.labels(await s.child(root, "one")), ["GET /a"]);
  const [inTwo] = await s.children(await s.child(root, "two"));
  await s.rec.commands["swaggerViewer.openOperation"](inTwo);
  assert.equal(shownFocus(s.rec).tag, "two");
  s.rec.answers.push(undefined);
  await s.rec.commands["swaggerViewer.search"]();
  const { items } = s.rec.prompts.find((p: any) => p.kind === "pick");
  assert.deepEqual(
    items.map((i: any) => i.detail),
    ["one, two"]
  );
});

// #15
test("search loads the APIs at the same time and names those that failed", async (t) => {
  const s = await start(
    t,
    {
      "/a": json(spec("A")),
      "/b": json(spec("B")),
      "/ui": html("swagger-ui"),
      "/v3/api-docs/swagger-config": json({
        urls: [
          { name: "ok", url: "/g-ok" },
          { name: "gone", url: "/svc/bad" },
        ],
      }),
      "/g-ok": json(spec("G")),
      "/svc/bad": () => ({ status: 500, body: "" }),
    },
    { grouped: "/ui", a: "/a", bad: "/svc/bad", b: "/b" }
  );
  s.rec.answers.push(undefined);
  await s.rec.commands["swaggerViewer.search"]();
  const { items } = s.rec.prompts.find((p: any) => p.kind === "pick");
  assert.deepEqual(
    items.map((i: any) => i.label),
    ["GET /G", "GET /A", "GET /B"]
  );
  assert.match(s.rec.msgs.join("\n"), /^WARN .*loading failed: (bad, grouped · gone|grouped · gone, bad)$/m);
  // The first API takes several requests in a row; the others do not wait for its last one.
  const order = s.srv.requests.map((r) => r.url);
  assert.ok(order.indexOf("/a") < order.indexOf("/g-ok"), order.join(" "));
  assert.ok(order.indexOf("/b") < order.indexOf("/g-ok"), order.join(" "));
});

// #16
test("Refresh redraws the open Swagger UI with the new spec, and opens none when it is closed", async (t) => {
  let title = "Old";
  const s = await start(t, { "/api": () => ({ body: JSON.stringify(spec(title)) }) }, { x: "/api" });
  await s.rec.commands["swaggerViewer.refresh"]();
  assert.equal(s.rec.panels.length, 0);
  const [root] = await s.children();
  await s.rec.commands["swaggerViewer.openSwaggerUI"](root);
  assert.equal(shownSpec(s.rec).info.title, "Old");
  title = "New";
  await s.rec.commands["swaggerViewer.refresh"]();
  assert.equal(shownSpec(s.rec).info.title, "New");
});

test("Refresh twice in a row ends with the spec of the second, also when the first is answered last", async (t) => {
  for (const firstStatus of [200, 500]) {
    let hits = 0;
    let releaseFirst = () => {};
    const api: Route = async () => {
      const n = ++hits;
      if (n === 2) await new Promise<void>((r) => (releaseFirst = r));
      return { status: n === 2 ? firstStatus : 200, body: JSON.stringify(spec(`V${n}`)) };
    };
    const s = await start(t, { "/api": api }, { x: "/api" });
    const [root] = await s.children();
    await s.rec.commands["swaggerViewer.openSwaggerUI"](root);
    const first = s.rec.commands["swaggerViewer.refresh"]();
    while (hits < 2) await new Promise((r) => setImmediate(r));
    await s.rec.commands["swaggerViewer.refresh"]();
    releaseFirst();
    await first;
    assert.equal(shownSpec(s.rec).info.title, "V3");
    assert.equal(s.rec.htmlSets.length, 2);
    assert.doesNotMatch(s.rec.msgs.join("\n"), /Failed/);
  }
});

// #17
test("a spec needed in several places at once is downloaded once; a load from before Refresh is not kept", async (t) => {
  let title = "Old";
  const s = await start(t, { "/api": () => ({ body: JSON.stringify(spec(title)) }) }, { x: "/api" });
  const [root] = await s.children();
  await Promise.all([s.children(root), s.children(root), s.children(root)]);
  assert.equal(s.hits("/api"), 1);

  await s.rec.commands["swaggerViewer.refresh"]();
  const before = s.children(root);
  while (s.hits("/api") < 2) await new Promise((r) => setImmediate(r));
  title = "New"; // the running load was answered with the old one
  await s.rec.commands["swaggerViewer.refresh"]();
  await before;
  assert.deepEqual(await s.labels(root), ["New"]);
});

// A route that answers only when it is released.
function held(body: () => object) {
  let release = () => {};
  const gate = new Promise<void>((r) => (release = r));
  let asked = () => {};
  const requested = new Promise<void>((r) => (asked = r));
  const route: Route = async () => {
    const text = JSON.stringify(body());
    asked();
    await gate;
    return { body: text };
  };
  return { route, release: () => release(), requested };
}
const GROUPS = {
  "/ui": html("swagger-ui"),
  "/v3/api-docs/swagger-config": json({
    urls: [
      { name: "g", url: "/g" },
      { name: "k", url: "/k" },
    ],
  }),
  "/g": json(spec("G")),
  "/k": json(spec("K")),
};

test("a failed load is tried again; one that was replaced meanwhile does not overwrite what replaced it", async (t) => {
  let up = false;
  const slow = held(() => spec("OLD"));
  const s = await start(
    t,
    {
      "/api": () => (up ? { body: JSON.stringify(spec("UP")) } : { status: 500, body: "" }),
      "/slow": slow.route,
    },
    { x: "/api" }
  );
  const [root] = await s.children();
  assert.deepEqual(await s.labels(root), ["Failed to load"]);
  up = true;
  assert.deepEqual(await s.labels(root), ["UP"]);

  const url = `${s.srv.origin}/slow`;
  const load = ensureSpec(s.context, url);
  await slow.requested;
  storeSpec(url, { specUrl: url, spec: spec("NEW") });
  slow.release();
  assert.equal((await load).spec.info?.title, "NEW");
  assert.equal(specCache.get(url)?.spec.info?.title, "NEW");
});

test("forgetting an API forgets its groups; loading it again keeps a group that is loaded", async (t) => {
  const s = await start(t, GROUPS, { x: "/ui" });
  const at = (p: string) => s.srv.origin + p;
  await ensureSpec(s.context, at("/ui"));
  await ensureSpec(s.context, at("/k"));
  forgetSpecs([at("/ui")]);
  assert.deepEqual(
    [specCache.has(at("/ui")), specCache.has(at("/g")), specCache.has(at("/k"))],
    [false, false, false]
  );
  const { spec: loaded } = await ensureSpec(s.context, at("/g"));
  await ensureSpec(s.context, at("/ui"));
  assert.equal(specCache.get(at("/g"))?.spec, loaded);
});

test("an API removed from the settings while it loads is not kept", async (t) => {
  const slow = held(() => spec("X"));
  const s = await start(t, { "/api": slow.route }, { x: "/api" });
  const [root] = await s.children();
  const load = s.children(root);
  await slow.requested;
  s.rec.config["swaggerViewer.specs"] = [];
  for (const f of s.rec.configListeners)
    f({ affectsConfiguration: (k: string) => /^swaggerViewer(\.specs)?$/.test(k) });
  slow.release();
  await load;
  assert.equal(specCache.has(`${s.srv.origin}/api`), false);
});

test("a spec stored by the settings tab brings its primary group along", async (t) => {
  const s = await start(t, GROUPS, {});
  await s.rec.commands["swaggerViewer.addApi"]();
  const form = { name: "", auth: "none", token: "", username: "", password: "" };
  await s.rec.panels.at(-1).send({ type: "save", data: { ...form, url: `${s.srv.origin}/ui` } });
  await waitFor(() => s.rec.config["swaggerViewer.specs"].length);
  const root = await waitForRoot(s.children);
  await s.labels(await s.child(root, "g"));
  assert.equal(s.hits("/g"), 1);
});
async function waitForRoot(children: () => Promise<any[]>) {
  for (;;) {
    const [root] = await children();
    if (root?._specUrl) return root;
    await new Promise((r) => setTimeout(r, 10));
  }
}

test("an API registered by its docs page: Refresh loads the spec once, and a click afterwards does not redraw", async (t) => {
  const s = await start(
    t,
    { "/ui": html('SwaggerUIBundle({ url: "/spec" })'), "/spec": json(spec("X")) },
    { x: "/ui" }
  );
  const [root] = await s.children();
  await s.rec.commands["swaggerViewer.openSwaggerUI"](root);
  await s.rec.commands["swaggerViewer.refresh"]();
  assert.deepEqual([s.rec.htmlSets.length, s.hits("/spec")], [2, 2]);
  await s.rec.commands["swaggerViewer.openSwaggerUI"](root);
  assert.deepEqual([s.rec.htmlSets.length, s.hits("/spec")], [2, 2]);
});

test("Refresh: no message without a panel, no new panel when it is closed meanwhile, no redraw for another API", async (t) => {
  let gate: ReturnType<typeof held> | undefined;
  const s = await start(
    t,
    { "/api": (r) => gate?.route(r) ?? { body: JSON.stringify(spec("X")) }, "/other": json(spec("O")) },
    { x: "/api", other: "/other" }
  );
  await s.rec.commands["swaggerViewer.refresh"]();
  assert.deepEqual(s.rec.msgs, ["Swagger refreshed."]);
  const [root] = await s.children();
  await s.rec.commands["swaggerViewer.openSwaggerUI"](root);
  forgetSpecs(); // so that redrawing would show: the same spec is not drawn again
  await redrawShown(s.context, [`${s.srv.origin}/other`]);
  assert.equal(s.rec.htmlSets.length, 1);
  gate = held(() => spec("X"));
  const refresh = s.rec.commands["swaggerViewer.refresh"]();
  await gate.requested;
  s.rec.panels[0].dispose();
  gate.release();
  await refresh;
  assert.equal(s.rec.panels.length, 1);
});

test("search finds webhooks, and an API whose swagger-config lists one group", async (t) => {
  const s = await start(
    t,
    {
      "/ui": html("swagger-ui"),
      "/v3/api-docs/swagger-config": json({ urls: [{ name: "g", url: "/g" }] }),
      "/g": json(spec("G", { webhooks: { hook: { post: op() } } })),
    },
    { api: "/ui" }
  );
  s.rec.answers.push("POST hook");
  await s.rec.commands["swaggerViewer.search"]();
  const { items } = s.rec.prompts.find((p: any) => p.kind === "pick");
  assert.deepEqual(
    items.map((i: any) => [i.label, i.detail]),
    [
      ["GET /G", "G"],
      ["POST hook", "Webhooks"],
    ]
  );
  assert.equal(shownFocus(s.rec).tag, "webhooks");
});

test("endpoints show their summary as a tooltip; the Webhooks node shows their number; an empty tag is none", async (t) => {
  const s = await start(
    t,
    {
      "/api": json(
        spec("X", {
          paths: { "/a": { get: op({ tags: [""], summary: "Sum" }), post: null } },
          webhooks: { a: { post: op(), get: op() }, b: { post: null } },
        })
      ),
      "/v2": json({ swagger: "2.0", paths: {}, webhooks: { w: { post: op() } } }),
    },
    { x: "/api", two: "/v2" }
  );
  const [x, two] = await s.children();
  assert.deepEqual(
    (await s.children(x)).map((n) => [n.label, n.description]),
    [
      ["Other", "1"],
      ["Webhooks", "2"],
    ]
  );
  const [get] = await s.children(await s.child(x, "Other"));
  assert.equal(get.tooltip, "Sum");
  assert.deepEqual(await s.labels(two), []);
});

test("entries of the same API, also with a slash at the end, are one; removing it removes them all", async (t) => {
  const s = await start(t, { "/api": json(spec("X")) }, { first: "/api", second: "/api/", other: "/o" });
  s.rec.config["swaggerViewer.url"] = `${s.srv.origin}/api`;
  assert.deepEqual(await s.labels(), ["first", "other"]);
  const [root] = await s.children();
  s.rec.answers.push("Remove API");
  await s.rec.commands["swaggerViewer.removeApi"](root);
  assert.deepEqual(await s.labels(), ["other"]);
  assert.equal(s.rec.config["swaggerViewer.specs"].length, 1);
});

// #18
test("the same URL registered twice is one API: the first entry", async (t) => {
  const s = await start(t, { "/api": json(spec("X")) }, { first: "/api", other: "/o" });
  const [first, other] = s.rec.config["swaggerViewer.specs"];
  s.rec.config["swaggerViewer.specs"] = [first, other, { ...first, name: "second" }];
  const roots = await s.children();
  assert.deepEqual(
    roots.map((r) => r.label),
    ["first", "other"]
  );
  assert.equal(new Set(roots.map((r) => r.id)).size, roots.length);
});
