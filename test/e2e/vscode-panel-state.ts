// Real VS Code probe of the Swagger UI panel in a background tab: the Try it out input is kept, a response that
// arrives meanwhile is shown, a tree click while it is hidden opens that operation, Refresh keeps the
// operation being viewed, and closing the tab removes the page.
//
//   npm run build && node --import tsx test/e2e/vscode-panel-state.ts
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import type { Page } from "@playwright/test";
import { findFrame, launchVSCode, sleep } from "./vscode";

const RESPONSE_DELAY = 3000;
const answered: string[] = [];
const op = (parameters: object[] = []) => ({
  get: { tags: ["t"], parameters, responses: { "200": { description: "ok" } } },
});
const spec = {
  openapi: "3.0.0",
  info: { title: "Panel", version: "1" },
  paths: {
    "/slow/{id}": op([{ name: "id", in: "path", required: true, schema: { type: "string" } }]),
    "/other": op(),
  },
};
const server = http.createServer((req, res) => {
  res.setHeader("Content-Type", "application/json");
  if (!req.url!.startsWith("/slow/")) return void res.end(JSON.stringify(spec));
  setTimeout(() => {
    answered.push(req.url!);
    res.end(JSON.stringify({ answer: req.url }));
  }, RESPONSE_DELAY);
});

const swaggerFrame = (win: Page) => findFrame(win, "#swagger-ui");
const pageState = async (win: Page) =>
  (await swaggerFrame(win))?.evaluate(() => ({
    open: [...document.querySelectorAll(".opblock.is-open .opblock-summary-path")].map((e) => e.textContent),
    input: document.querySelector<HTMLInputElement>(".parameters input")?.value,
    response: document.querySelector(".live-responses-table .microlight")?.textContent ?? null,
  }));

let failed = false;
function check(name: string, ok: boolean, seen: unknown): void {
  if (!ok) failed = true;
  console.log(ok ? "ok  " : "FAIL", name, JSON.stringify(seen));
}

(async () => {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as AddressInfo;
  const s = await launchVSCode({
    "swaggerViewer.specs": [{ name: "sample", url: `http://127.0.0.1:${port}/v3/api-docs` }],
  });
  const { win, row } = s;
  const tab = win.locator(".tabs-container .tab", { hasText: "Panel" }).first();
  // A new untitled editor in the panel's group comes to the front.
  const hide = async () => {
    await tab.click();
    await win.keyboard.press("Meta+N");
    await sleep(1000);
  };
  try {
    await s.showOpenApiView();
    for (const label of ["sample", "t"]) {
      await row(label).click();
      await sleep(1500);
    }
    await row("GET /slow/{id}").click();
    await sleep(4000);
    const page = (await swaggerFrame(win))!;
    await page.locator(".try-out__btn").click();
    await page.locator(".parameters input").fill("abc");
    await page.locator("button.execute").click();
    await hide();
    check("hidden before the response arrives", answered.length === 0, answered);
    await sleep(RESPONSE_DELAY + 1000);
    check("the response arrived while hidden", answered.length === 1, answered);

    await tab.click();
    await sleep(1500);
    let st = await pageState(win);
    check("shown again: input kept", st?.input === "abc", st);
    check("shown again: response shown", !!st?.response?.includes("/slow/abc"), st);

    await hide();
    await row("GET /other").click();
    await sleep(2500);
    st = await pageState(win);
    check("tree click while hidden opens the operation", !!st?.open.some((p) => p?.includes("other")), st);
    check("tree click while hidden keeps the input", st?.input === "abc", st);

    await win.locator('.part.sidebar [aria-label^="Refresh"]').first().click();
    await sleep(4000);
    st = await pageState(win);
    check("Refresh keeps the operation being viewed", !!st?.open.some((p) => p?.includes("other")), st);

    await tab.click();
    await win.keyboard.press("Meta+W");
    await sleep(1500);
    check("closing the tab removes the page", (await swaggerFrame(win)) === null, null);
  } finally {
    await s.close();
    server.close();
  }
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
