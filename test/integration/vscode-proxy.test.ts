// VS Code replaces http.request for extensions; with http.proxySupport "override" its version ignores the
// request's agent. swaggerViewer.proxy must work anyway. (Own file: the replacement has to be in place
// before the extension loads http.)
import { test, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import * as net from "node:net";
import type { AddressInfo } from "node:net";
import { fakeVscode, makeContext, startServer, specJson } from "../helpers/harness";

test("swaggerViewer.proxy is used although VS Code overrides the request's agent", async () => {
  // As in VS Code's proxyResolver.ts (mergeModules): the originals stay in __vscodeOriginal.
  const original = http.request;
  const patched = (url: URL, options: http.RequestOptions, cb: (res: http.IncomingMessage) => void) =>
    original(url, { ...options, agent: undefined }, cb);
  Object.assign(http, { __vscodeOriginal: { ...http }, request: patched });
  after(() => void Object.assign(http, { request: original }));
  const ext = await import("../../src/extension");

  const srv = await startServer({
    "/v3/api-docs": () => ({ body: specJson("P", { "/x": { get: { tags: ["t"], responses: {} } } }) }),
  });
  after(() => srv.close());
  // The host name exists only for the proxy.
  const url = `http://api.corp.invalid:${new URL(srv.origin).port}/v3/api-docs`;
  const connects: string[] = [];
  const proxy = http.createServer().on("connect", (req, client) => {
    connects.push(req.url!);
    const up = net.connect(Number(new URL(srv.origin).port), "127.0.0.1", () => {
      client.write("HTTP/1.1 200 OK\r\n\r\n");
      up.pipe(client);
      client.pipe(up);
    });
    client.on("error", () => up.destroy());
    up.on("error", () => client.destroy());
  });
  await new Promise<void>((r) => proxy.listen(0, "127.0.0.1", r));
  after(() => void proxy.close());

  const labels = async (config: Record<string, unknown>) => {
    fakeVscode.__reset();
    const rec = fakeVscode.__rec;
    Object.assign(rec.config, { "swaggerViewer.specs": [{ name: "p", url }], ...config });
    ext.activate(makeContext().context);
    await rec.commands["swaggerViewer.refresh"]();
    const [root] = await rec.treeProvider.getChildren();
    return (await rec.treeProvider.getChildren(root)).map((n: any) => n.label);
  };
  const address = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`;
  const override = { "http.proxySupport": "override" };
  assert.deepEqual(await labels({ ...override, "swaggerViewer.proxy": address }), ["t"]);
  assert.deepEqual([...new Set(connects)], [new URL(url).host]);
  // VS Code's own proxy setting is left to VS Code.
  assert.deepEqual(await labels({ ...override, "http.proxy": address }), ["Failed to load"]);
});
