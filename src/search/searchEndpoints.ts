// Endpoint search palette.
import * as vscode from "vscode";
import { getSpecConfigs } from "../apis/registry";
import { listEndpoints } from "../spec/model";
import { ensureSpec } from "../spec/specStore";
import { openOperation } from "../swaggerUi/openOperation";
import type { Node } from "../tree/apiTree";

export async function searchEndpoints(context: vscode.ExtensionContext): Promise<void> {
  const configs = getSpecConfigs();
  if (!configs.length) {
    vscode.window.showWarningMessage(vscode.l10n.t("No Swagger spec registered."));
    return;
  }
  const multi = configs.length > 1;
  const items: (vscode.QuickPickItem & { node: Node })[] = [];
  for (const c of configs) {
    // A spec with springdoc groups is searched group by group.
    let sources: { url: string; group?: string }[] = [{ url: c.url }];
    try {
      const res = await ensureSpec(context, c.url);
      if (res.groups && res.groups.length > 1)
        sources = res.groups.map((g) => ({ url: g.url, group: g.name }));
    } catch {
      continue; /* if one spec fails, keep searching the rest */
    }
    for (const src of sources) {
      try {
        const res = await ensureSpec(context, src.url);
        for (const e of listEndpoints(res.spec)) {
          const node: Node = new vscode.TreeItem(`${e.method} ${e.path}`);
          node._specUrl = src.url;
          node._kind = "endpoint";
          node._path = e.path;
          node._method = e.method;
          node._tag = e.tag;
          node._operationId = e.operationId;
          const where = [multi || src.group ? c.name : "", src.group || "", e.tag].filter(Boolean);
          items.push({
            label: `${e.method} ${e.path}`,
            description: e.summary,
            detail: where.join(" · "),
            node,
          });
        }
      } catch {
        /* if one group fails, keep searching the rest */
      }
    }
  }
  const pick = await vscode.window.showQuickPick(items, {
    placeHolder: vscode.l10n.t("Search endpoints (method/path/summary)"),
    matchOnDescription: true,
    matchOnDetail: true,
  });
  if (pick) await openOperation(context, pick.node);
}
