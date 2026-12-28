// Every message the code translates has a Korean translation with the same placeholders, and error messages
// of the modules that do not import vscode go through the editor's translation.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import * as ts from "typescript";
import { fakeVscode, makeContext, REPO_ROOT } from "../helpers/harness";
import * as ext from "../../src/extension";
import { t } from "../../src/l10n";
import { request } from "../../src/network/http";

const ko: Record<string, string> = JSON.parse(
  fs.readFileSync(path.join(REPO_ROOT, "l10n", "bundle.l10n.ko.json"), "utf8")
);

// The first argument of each t(…) / vscode.l10n.t(…) call.
function translatedMessages(): Set<string> {
  const found = new Set<string>();
  const src = path.join(REPO_ROOT, "src");
  for (const f of fs.readdirSync(src, { recursive: true }) as string[]) {
    if (!f.endsWith(".ts") || f.endsWith(".test.ts")) continue;
    const file = ts.createSourceFile(f, fs.readFileSync(path.join(src, f), "utf8"), ts.ScriptTarget.Latest);
    const visit = (n: ts.Node): void => {
      if (ts.isCallExpression(n) && n.arguments[0] && ts.isStringLiteralLike(n.arguments[0])) {
        const callee = n.expression;
        const name = ts.isPropertyAccessExpression(callee)
          ? callee.name.text
          : ts.isIdentifier(callee) && callee.text;
        if (name === "t") found.add(n.arguments[0].text);
      }
      ts.forEachChild(n, visit);
    };
    visit(file);
  }
  return found;
}

test("every translated message is in the Korean bundle, with the same placeholders", () => {
  const messages = translatedMessages();
  assert.ok(messages.has("Invalid URL: {0}") && messages.has("API Settings"), "the messages are found");
  assert.deepEqual(
    [...messages].filter((m) => !(m in ko)),
    []
  );
  const placeholders = (s: string) => (s.match(/\{\d+\}/g) || []).sort().join();
  for (const [en, translated] of Object.entries(ko)) assert.equal(placeholders(translated), placeholders(en));
});

test("before the extension is active, every placeholder is filled in, in any order", () => {
  assert.equal(t("{1} of {0}, {1}: {2}", 7, "a", "b"), "a of 7, a: b");
});

test("network errors use the editor's language once the extension is active", async () => {
  fakeVscode.__reset();
  const { l10n } = fakeVscode as any;
  const { t } = l10n;
  after(() => (l10n.t = t));
  l10n.t = (s: string, ...a: unknown[]) => t(ko[s] ?? s, ...a);
  ext.activate(makeContext().context);
  await assert.rejects(request({}, { method: "GET", url: "nope" }), /^Error: 잘못된 주소: nope$/);
});
