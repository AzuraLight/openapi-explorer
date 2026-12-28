import { test, expect } from "@playwright/test";
import * as fs from "node:fs";
import { startServer, type TestServer } from "../helpers/harness";
import { renderWebview, openInPage } from "./render";

let srv: TestServer;
test.beforeAll(async () => {
  srv = await startServer({ "/ping": () => ({ body: '{"pong":true}' }) });
});
test.afterAll(() => srv.close());

for (const colorScheme of ["light", "dark"] as const) {
  test(`the page follows the VS Code theme, also while open (OS theme: ${colorScheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme }); // Swagger UI's own dark mode would follow this one
    const spec = { openapi: "3.0.0", info: { title: "T", version: "1" }, paths: { "/a": { get: {} } } };
    await openInPage(page, renderWebview(spec, "http://127.0.0.1:1/v3/api-docs"));
    // The classes VS Code sets on <body> for each theme kind
    for (const [classes, background] of [
      ["vscode-dark", "rgb(28, 32, 34)"],
      ["vscode-light", "rgb(255, 255, 255)"],
      ["vscode-high-contrast", "rgb(28, 32, 34)"],
      ["vscode-high-contrast-light vscode-high-contrast", "rgb(255, 255, 255)"],
    ]) {
      await page.evaluate((c) => (document.body.className = c), classes);
      await expect(page.locator("body")).toHaveCSS("background-color", background);
      await expect(page.locator("html")).toHaveClass(background === "rgb(28, 32, 34)" ? "dark-mode" : "");
    }
  });
}

for (const [theme, os] of [
  ["dark", "light"],
  ["light", "dark"],
] as const) {
  test(`a page that opens in a ${theme} VS Code theme has it from the start (OS theme: ${os})`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: os });
    const spec = { openapi: "3.0.0", info: { title: "T", version: "1" }, paths: { "/a": { get: {} } } };
    const r = renderWebview(spec, "http://127.0.0.1:1/v3/api-docs");
    // VS Code hands the page over with its theme class already on <body>.
    fs.writeFileSync(
      r.file,
      fs.readFileSync(r.file, "utf8").replace("<body>", `<body class="vscode-${theme}">`)
    );
    await openInPage(page, r);
    await expect(page.locator("html")).toHaveClass(theme === "dark" ? "dark-mode" : "");
  });
}

test("webview renders operations and Try it out goes through the extension proxy", async ({ page }) => {
  const spec = {
    openapi: "3.0.0",
    info: { title: "Smoke", version: "1" },
    paths: {
      "/ping": {
        get: { operationId: "ping", tags: ["health"], responses: { "200": { description: "ok" } } },
      },
    },
  };
  const r = renderWebview(spec, `${srv.origin}/v3/api-docs`);
  await openInPage(page, r);
  await page.locator("#operations-tag-health").click(); // tags start collapsed
  const op = page.locator("#operations-health-ping");
  await op.locator(".opblock-summary-control").click();
  await op.locator("button.try-out__btn").click();
  await op.locator("button.execute").click();
  await expect(op.locator(".live-responses-table tbody .response-col_status").first()).toContainText("200");
  expect(r.sent.some((m) => m.type === "swaggerFetch" && m.url.endsWith("/ping"))).toBe(true);
  expect(srv.requests.some((q) => q.url === "/ping")).toBe(true);
});
