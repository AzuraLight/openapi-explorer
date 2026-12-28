import { test } from "node:test";
import assert from "node:assert/strict";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import { request, stripSensitiveHeaders } from "./http";

test("stripSensitiveHeaders removes auth/cookie case-insensitively, keeps others", () => {
  const out = stripSensitiveHeaders({
    Authorization: "Bearer x",
    cookie: "a=b",
    "Proxy-Authorization": "y",
    Accept: "application/json",
  });
  assert.deepEqual(out, { Accept: "application/json" });
});

// Start a test server that dispatches to the handler, and return a close function.
function startServer(
  handler: (req: http.IncomingMessage, res: http.ServerResponse) => void
): Promise<{ port: number; close: () => Promise<void> }> {
  return new Promise((resolve) => {
    const srv = http.createServer(handler);
    srv.listen(0, "127.0.0.1", () => {
      const port = (srv.address() as AddressInfo).port;
      resolve({ port, close: () => new Promise((r) => srv.close(() => r())) });
    });
  });
}

test("cross-origin redirect drops Authorization header", async () => {
  // Destination server: echoes the received authorization header straight into the body
  const dest = await startServer((req, res) => {
    res.end(JSON.stringify({ auth: req.headers["authorization"] ?? null }));
  });
  // Origin server: 302 redirects to dest on a different port (= different origin)
  const origin = await startServer((_req, res) => {
    res.writeHead(302, { Location: `http://127.0.0.1:${dest.port}/echo` });
    res.end();
  });
  try {
    const r = await request(
      { headers: { Authorization: "Bearer secret" } },
      { method: "GET", url: `http://127.0.0.1:${origin.port}/start` }
    );
    assert.equal(JSON.parse(r.body).auth, null, "token must not be forwarded to a different origin");
  } finally {
    await origin.close();
    await dest.close();
  }
});

test("same-origin redirect keeps Authorization header", async () => {
  const srv = await startServer((req, res) => {
    if (req.url === "/start") {
      res.writeHead(302, { Location: "/echo" });
      res.end();
      return;
    }
    res.end(JSON.stringify({ auth: req.headers["authorization"] ?? null }));
  });
  try {
    const r = await request(
      { headers: { Authorization: "Bearer secret" } },
      { method: "GET", url: `http://127.0.0.1:${srv.port}/start` }
    );
    assert.equal(JSON.parse(r.body).auth, "Bearer secret", "same-origin redirect keeps the token");
  } finally {
    await srv.close();
  }
});

// ---- defects found on 2026-11-13 ----
import * as https from "node:https";
import * as net from "node:net";
import * as tls from "node:tls";
import * as zlib from "node:zlib";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { caBundle, clearHttpCaches, resolveProxy, agentFor } from "./http";

test("caCertPath adds to Node's trusted CAs instead of replacing them; a missing file is an error", () => {
  const dir = mkdtempSync(join(tmpdir(), "oae-ca-"));
  const pem = tls.rootCertificates[0];
  writeFileSync(join(dir, "ca.pem"), pem);
  const ca = caBundle(join(dir, "ca.pem"))!;
  assert.ok(ca.length > tls.rootCertificates.length);
  assert.ok(ca.includes(tls.rootCertificates[5]));
  assert.throws(() => caBundle(join(dir, "missing.pem")), /missing\.pem/);
  assert.equal(caBundle(undefined), undefined);
});

test("NO_PROXY: listed hosts (exact, domain suffix, port, *) bypass the environment proxy", () => {
  const saved = { ...process.env };
  try {
    process.env.HTTP_PROXY = "http://proxy:8080";
    process.env.HTTPS_PROXY = "http://proxy:8080";
    process.env.NO_PROXY = "127.0.0.1,.corp.example, localhost:3000";
    assert.equal(resolveProxy(undefined, new URL("http://127.0.0.1:9/x")), undefined);
    assert.equal(resolveProxy(undefined, new URL("https://api.corp.example/x")), undefined);
    assert.equal(resolveProxy(undefined, new URL("http://localhost:3000/")), undefined);
    assert.equal(resolveProxy(undefined, new URL("http://localhost:4000/")), "http://proxy:8080");
    assert.equal(resolveProxy(undefined, new URL("https://example.com/")), "http://proxy:8080");
    // The proxy setting wins over the environment proxy, but not over the no-proxy list (as in VS Code).
    assert.equal(resolveProxy("http://p2:1", new URL("https://example.com/")), "http://p2:1");
    assert.equal(resolveProxy("http://p2:1", new URL("http://127.0.0.1/")), undefined);
    // A no-proxy setting (http.noProxy) replaces NO_PROXY.
    const list = ["example.com"];
    assert.equal(resolveProxy("http://p2:1", new URL("https://a.example.com/"), list), undefined);
    assert.equal(resolveProxy("http://p2:1", new URL("http://127.0.0.1/"), list), "http://p2:1");
    // IPv6 addresses, without and with brackets and a port.
    const v6 = new URL("http://[::1]:3000/");
    for (const entry of ["::1", "[::1]", "[::1]:3000"])
      assert.equal(resolveProxy("http://p2:1", v6, [entry]), undefined, entry);
    assert.equal(resolveProxy("http://p2:1", v6, ["[::1]:4000"]), "http://p2:1");
    process.env.NO_PROXY = "*";
    assert.equal(resolveProxy(undefined, new URL("https://example.com/")), undefined);
  } finally {
    process.env = saved;
  }
});

test("303 (and 301/302 after POST) continue as GET without the body; 307 keeps method and body", async () => {
  const seen: string[] = [];
  const srv = await startServer((req, res) => {
    let b = "";
    req.on("data", (c) => (b += c));
    req.on("end", () => {
      seen.push(`${req.method} ${req.url} ${b}`);
      const to: Record<string, [number, string]> = {
        "/s303": [303, "/done"],
        "/s302": [302, "/done"],
        "/s307": [307, "/done"],
      };
      const r = to[req.url || ""];
      if (r) {
        res.writeHead(r[0], { Location: r[1] });
        res.end();
      } else res.end("ok");
    });
  });
  try {
    for (const p of ["/s303", "/s302", "/s307"]) {
      await request({}, { method: "POST", url: `http://127.0.0.1:${srv.port}${p}`, body: "x=1" });
    }
    assert.deepEqual(seen, [
      "POST /s303 x=1",
      "GET /done ",
      "POST /s302 x=1",
      "GET /done ",
      "POST /s307 x=1",
      "POST /done x=1",
    ]);
  } finally {
    await srv.close();
  }
});

test("HTTPS agents are reused (keep-alive) for the same TLS settings", () => {
  const a = agentFor({ strictSSL: true }, new URL("https://a.example/x"));
  const b = agentFor({ strictSSL: true }, new URL("https://b.example/y"));
  const c = agentFor({ strictSSL: false }, new URL("https://a.example/x"));
  assert.ok(a && a === b);
  assert.notEqual(a, c);
  assert.equal((a as any).keepAlive, true);
});

test("strictSSL: false and caCertPath apply to the target also through a proxy", async () => {
  const dir = mkdtempSync(join(tmpdir(), "oae-tls-"));
  const [key, cert] = [join(dir, "key.pem"), join(dir, "cert.pem")];
  const subject = ["-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost"];
  execFileSync(
    "openssl",
    ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-keyout", key, "-out", cert, ...subject],
    { stdio: "ignore" }
  );
  const target = https.createServer({ key: readFileSync(key), cert: readFileSync(cert) }, (_req, res) =>
    res.end("ok")
  );
  await new Promise<void>((r) => target.listen(0, "127.0.0.1", r));
  let tunnels = 0;
  const proxy = http.createServer().on("connect", (_req, client) => {
    tunnels++;
    const up = net.connect((target.address() as AddressInfo).port, "127.0.0.1", () => {
      client.write("HTTP/1.1 200 OK\r\n\r\n");
      up.pipe(client);
      client.pipe(up);
    });
    up.on("error", () => client.destroy());
    client.on("error", () => up.destroy());
  });
  await new Promise<void>((r) => proxy.listen(0, "127.0.0.1", r));
  const opts = { proxy: `http://127.0.0.1:${(proxy.address() as AddressInfo).port}` };
  const get = { method: "GET", url: `https://localhost:${(target.address() as AddressInfo).port}/` };
  const saved = { ...process.env };
  delete process.env.NO_PROXY;
  delete process.env.no_proxy;
  try {
    assert.equal((await request({ ...opts, strictSSL: false }, get)).body, "ok");
    assert.equal((await request({ ...opts, caCertPath: cert }, get)).body, "ok");
    await assert.rejects(request(opts, get), /self-signed certificate/);
    assert.equal(tunnels, 3);
  } finally {
    process.env = saved;
    clearHttpCaches();
    target.close();
    proxy.close();
  }
});

test("a response cut off midway fails instead of never finishing", { timeout: 5000 }, async () => {
  const srv = await startServer((_req, res) => {
    res.writeHead(200, { "Content-Length": "1000" });
    res.write("partial");
    setTimeout(() => res.destroy(), 50);
  });
  try {
    await assert.rejects(request({}, { method: "GET", url: `http://127.0.0.1:${srv.port}/` }), /aborted/);
  } finally {
    await srv.close();
  }
});

test("the timeout and the size limit also end a response that has started", { timeout: 10_000 }, async () => {
  const srv = await startServer((req, res) => {
    if (req.url === "/stall") return void res.write("partial");
    res.end(Buffer.alloc(26 * 1024 * 1024));
  });
  const url = (p: string) => `http://127.0.0.1:${srv.port}${p}`;
  const get = (p: string) => request({ timeoutMs: 1000 }, { method: "GET", url: url(p) });
  try {
    await assert.rejects(get("/stall"), { message: `Request timed out (1000ms): ${url("/stall")}` });
    await assert.rejects(get("/big"), { message: `Response too large (>26214400 bytes): ${url("/big")}` });
  } finally {
    await srv.close();
  }
});

test("a redirect to an invalid Location is an error", { timeout: 5000 }, async () => {
  const srv = await startServer((_req, res) => {
    res.writeHead(302, { Location: "http://[bad" });
    res.end();
  });
  try {
    await assert.rejects(
      request({}, { method: "GET", url: `http://127.0.0.1:${srv.port}/` }),
      /Invalid redirect location "http:\/\/\[bad"/
    );
  } finally {
    await srv.close();
  }
});

test("gzip, deflate and br responses are decompressed; a broken or oversized one is an error", async () => {
  const text = '{"openapi":"3.0.0"}';
  const bodies: Record<string, [string, Buffer]> = {
    "/gzip": ["gzip", zlib.gzipSync(text)],
    "/deflate": ["deflate", zlib.deflateSync(text)],
    "/raw-deflate": ["deflate", zlib.deflateRawSync(text)],
    "/br": ["br", zlib.brotliCompressSync(text)],
    "/two": ["gzip, br", zlib.brotliCompressSync(zlib.gzipSync(text))],
    "/partly-other": ["x-other, gzip", Buffer.from(text)],
    "/six": ["gzip, gzip, gzip, gzip, gzip, gzip", Buffer.from(text)],
    "/empty": ["gzip", Buffer.alloc(0)],
    "/other": ["x-other", Buffer.from(text)],
    "/broken": ["gzip", Buffer.from("not gzip")],
    "/bomb": ["gzip", zlib.gzipSync(Buffer.alloc(26 * 1024 * 1024))],
  };
  const srv = await startServer((req, res) => {
    const [encoding, body] = bodies[req.url!];
    res.writeHead(200, { "Content-Encoding": encoding });
    res.end(body);
  });
  const url = (p: string) => `http://127.0.0.1:${srv.port}${p}`;
  const get = (p: string) => request({}, { method: "GET", url: url(p) });
  try {
    for (const p of ["/gzip", "/deflate", "/raw-deflate", "/br", "/two", "/other", "/partly-other"])
      assert.equal((await get(p)).body, text, p);
    assert.equal((await get("/empty")).body, "");
    await assert.rejects(get("/six"), { message: `Too many content codings (6): ${url("/six")}` });
    await assert.rejects(get("/broken"), {
      message: `Cannot decode the gzip response (incorrect header check): ${url("/broken")}`,
    });
    await assert.rejects(get("/bomb"), { message: `Response too large (>26214400 bytes): ${url("/bomb")}` });
  } finally {
    await srv.close();
  }
});
