import { test } from "node:test";
import assert from "node:assert/strict";
import { candidateUrls, resolveSpec } from "./specLoader";
import type { Fetcher, HttpResponse } from "../types";

test("candidateUrls includes NestJS -json and common spec paths", () => {
  const cands = candidateUrls("https://gw.example.com/api-docs", "https://gw.example.com");
  assert.ok(cands.includes("https://gw.example.com/api-docs-json"));
  assert.ok(cands.includes("https://gw.example.com/v3/api-docs"));
  assert.ok(cands.includes("https://gw.example.com/swagger.json"));
});

test("candidateUrls excludes petstore default", () => {
  const cands = candidateUrls("https://petstore.swagger.io/v2/swagger.json", "https://petstore.swagger.io");
  assert.equal(cands.length, 0);
});

// Whether it discovers the actual spec from a UI (HTML) page via candidate paths (-json)
test("resolveSpec auto-discovers spec from UI page", async () => {
  const specJson = JSON.stringify({ openapi: "3.0.0", info: { title: "X" }, paths: {} });
  const fetcher: Fetcher = async (url): Promise<HttpResponse> => {
    if (url.endsWith("/api-docs")) {
      return { ok: true, status: 200, contentType: "text/html", body: "<html>swagger-ui</html>" };
    }
    if (url.endsWith("/api-docs-json")) {
      return { ok: true, status: 200, contentType: "application/json", body: specJson };
    }
    return { ok: false, status: 404, contentType: "application/json", body: "{}" };
  };
  const res = await resolveSpec("https://gw.example.com/api-docs", { fetcher });
  assert.equal(res.specUrl, "https://gw.example.com/api-docs-json");
  assert.equal(res.spec.info?.title, "X");
});

test("resolveSpec uses spec URL directly when JSON returned", async () => {
  const specJson = JSON.stringify({ openapi: "3.0.0", paths: {} });
  const fetcher: Fetcher = async (): Promise<HttpResponse> => ({
    ok: true,
    status: 200,
    contentType: "application/json",
    body: specJson,
  });
  const res = await resolveSpec("https://gw.example.com/v3/api-docs", { fetcher });
  assert.equal(res.specUrl, "https://gw.example.com/v3/api-docs");
});

// E2: a UTF-8 BOM before the JSON must not break parsing
test("resolveSpec accepts JSON with a UTF-8 BOM", async () => {
  const fetcher: Fetcher = async (url) =>
    url === "https://bom.example.com/v3/api-docs"
      ? { ok: true, status: 200, contentType: "application/json", body: '﻿{"openapi":"3.0.0","paths":{}}' }
      : { ok: false, status: 404, contentType: "", body: "" };
  const r = await resolveSpec("https://bom.example.com/v3/api-docs", { fetcher });
  assert.equal(r.specUrl, "https://bom.example.com/v3/api-docs");
});
