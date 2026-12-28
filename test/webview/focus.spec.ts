// R6: selecting an endpoint/model in the tree scrolls to it and expands it in Swagger UI.
import { test, expect } from "@playwright/test";
import { renderWebview, openInPage } from "./render";

const spec = {
  openapi: "3.0.0",
  info: { title: "Focus", version: "1" },
  paths: {
    "/users/{id}": {
      get: {
        operationId: "get user.by id",
        tags: ["User Management"],
        responses: { "200": { description: "ok" } },
      },
    },
    "/health": { get: { tags: ["ops"], responses: { "200": { description: "ok" } } } },
  },
  components: { schemas: { UserDto: { type: "object", properties: { id: { type: "integer" } } } } },
};

async function focus(page: import("@playwright/test").Page, f: unknown) {
  await page.evaluate((m) => window.postMessage({ type: "focus", focus: m }, "*"), f);
}

test("operation whose tag contains a space and whose operationId has special characters expands", async ({
  page,
}) => {
  await openInPage(page, renderWebview(spec, "http://127.0.0.1:1/v3/api-docs"));
  await focus(page, {
    kind: "operation",
    tag: "User Management",
    operationId: "get user.by id",
    method: "GET",
    path: "/users/{id}",
  });
  await expect(page.locator(".opblock.is-open")).toHaveCount(1);
  await expect(page.locator(".opblock.is-open .opblock-summary-path")).toContainText("/users/{id}");
});

test("operation without operationId expands", async ({ page }) => {
  await openInPage(page, renderWebview(spec, "http://127.0.0.1:1/v3/api-docs"));
  await focus(page, { kind: "operation", tag: "ops", method: "GET", path: "/health" });
  await expect(page.locator(".opblock.is-open .opblock-summary-path")).toContainText("/health");
});

test("initial focus passed when the panel is created also expands the operation", async ({ page }) => {
  const r = renderWebview(
    spec,
    "http://127.0.0.1:1/v3/api-docs",
    {},
    {
      kind: "operation",
      tag: "ops",
      method: "GET",
      path: "/health",
    }
  );
  await openInPage(page, r);
  await expect(page.locator(".opblock.is-open .opblock-summary-path")).toContainText("/health");
});

test("model focus scrolls the model into view", async ({ page }) => {
  await openInPage(page, renderWebview(spec, "http://127.0.0.1:1/v3/api-docs"));
  await focus(page, { kind: "model", name: "UserDto" });
  await expect(page.locator("#model-UserDto")).toBeInViewport();
});

// ---- Panel memory (2026-11-13): starts collapsed, state survives a redraw ----

test("the panel starts with every tag collapsed (operations are not rendered up front)", async ({ page }) => {
  await openInPage(page, renderWebview(spec, "http://127.0.0.1:1/v3/api-docs"));
  await expect(page.locator(".opblock-tag")).toHaveCount(2);
  await expect(page.locator(".opblock")).toHaveCount(0);
});

test("focus opens a collapsed tag, then the operation, and the model in the collapsed Models section", async ({
  page,
}) => {
  await openInPage(page, renderWebview(spec, "http://127.0.0.1:1/v3/api-docs"));
  await focus(page, { kind: "operation", tag: "ops", method: "GET", path: "/health" });
  await expect(page.locator(".opblock.is-open .opblock-summary-path")).toContainText("/health");
  await focus(page, { kind: "model", name: "UserDto" });
  await expect(page.locator("#model-UserDto")).toBeInViewport();
});

test("after the page is redrawn, the operation being viewed is open again", async ({ page }) => {
  const r = renderWebview(spec, "http://127.0.0.1:1/v3/api-docs");
  await openInPage(page, r);
  await focus(page, { kind: "operation", tag: "ops", method: "GET", path: "/health" });
  await expect(page.locator(".opblock.is-open")).toHaveCount(1);
  await expect.poll(() => (r.state as any)?.focus?.path).toBe("/health");
  // Refresh or a changed spec file loads the page anew; VS Code hands it the saved state.
  const page2 = await page.context().newPage();
  await openInPage(page2, r);
  await expect(page2.locator(".opblock.is-open .opblock-summary-path")).toContainText("/health");
});

test("TRACE, a $ref path item, a second tag's section and a $ref webhook expand", async ({ page }) => {
  const op = (operationId: string) => ({ operationId, tags: ["one", "two"], responses: {} });
  const s = {
    openapi: "3.1.0",
    info: { title: "T", version: "1" },
    paths: { "/a": { trace: op("tr") }, "/r": { $ref: "#/components/pathItems/R" } },
    webhooks: { hook: { $ref: "#/components/pathItems/R" } },
    components: { pathItems: { R: { get: op("viaRef") } } },
  } as object;
  await openInPage(page, renderWebview(s, "http://127.0.0.1:1/v3/api-docs"));
  for (const [tag, operationId, method, path] of [
    ["two", "tr", "TRACE", "/a"],
    ["two", "viaRef", "GET", "/r"],
    ["webhooks", "viaRef", "GET", "hook"],
  ]) {
    await focus(page, { kind: "operation", tag, operationId, method, path });
    await expect(page.locator(`#operations-${tag}-${operationId}.is-open`)).toHaveCount(1);
  }
});

test("the selected operation ends at the top, also the last one; of two selected quickly, the second", async ({
  page,
}) => {
  const parameters = [...Array(20)].map((_, i) => ({
    name: `p${i}`,
    in: "query",
    schema: { type: "string" },
  }));
  const op = (operationId: string) => ({ operationId, tags: ["t"], parameters, responses: {} });
  const paths = { "/a": { get: op("a") }, "/b": { get: op("b") }, "/c": { get: op("c") } };
  await page.setViewportSize({ width: 600, height: 400 });
  await openInPage(page, renderWebview({ ...spec, paths, components: {} }, "http://127.0.0.1:1/v3/api-docs"));
  const select = (id: string) =>
    focus(page, { kind: "operation", tag: "t", operationId: id, method: "GET", path: `/${id}` });
  const top = (id: string) =>
    page.locator(`#operations-t-${id}`).evaluate((el) => Math.round(el.getBoundingClientRect().top));
  await select("c");
  await expect.poll(() => top("c")).toBe(0);
  await select("a");
  await select("b");
  await expect.poll(() => top("b")).toBe(0);
  await page.waitForTimeout(500); // nothing scrolls away from it afterwards
  expect(await top("b")).toBe(0);
});

test("a large spec renders a small page (collapsed start)", async ({ page }) => {
  const paths: Record<string, Record<string, any>> = {};
  for (let i = 0; i < 2000; i++)
    paths[`/r${i}`] = { get: { tags: [`tag${i % 100}`], responses: { "200": { description: "ok" } } } };
  await openInPage(page, renderWebview({ ...spec, paths }, "http://127.0.0.1:1/v3/api-docs"));
  const nodes = await page.evaluate(() => document.getElementsByTagName("*").length);
  expect(nodes).toBeLessThan(5000);
});
