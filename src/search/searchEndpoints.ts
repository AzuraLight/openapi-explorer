import * as vscode from "vscode";
import { specEntries, type SpecConfig } from "../apis/registry";
import { listEndpoints, listWebhooks } from "../spec/model";
import { ensureSpec } from "../spec/specStore";
import { openOperation } from "../swaggerUi/openOperation";
import { operationNode, WEBHOOKS, type Node } from "../tree/apiTree";
import type { EndpointSummary } from "../types";

type Item = vscode.QuickPickItem & { node: Node };

export async function searchEndpoints(context: vscode.ExtensionContext): Promise<void> {
  const configs = specEntries();
  if (!configs.length) {
    vscode.window.showWarningMessage(vscode.l10n.t("No Swagger spec registered."));
    return;
  }
  const multi = configs.length > 1;
  // Not searched because they did not load: the rest is searched, and the user is told.
  const failed: string[] = [];

  const itemsOf = async (c: SpecConfig, url: string, group?: string): Promise<Item[]> => {
    const { spec } = await ensureSpec(context, url);
    const item = (e: EndpointSummary, kind: "endpoint" | "webhook", tags: string[]): Item => ({
      label: `${e.method} ${e.path}`,
      description: e.summary,
      detail: [multi || group ? c.name : "", group || "", tags.join(", ")].filter(Boolean).join(" · "),
      node: operationNode(url, e, kind, tags[0]),
    });
    return [
      ...listEndpoints(spec).map((e) => item(e, "endpoint", e.tags)),
      ...listWebhooks(spec).map((e) => item(e, "webhook", [WEBHOOKS])),
    ];
  };
  const orFailed = (name: string) => (): Item[] => {
    failed.push(name);
    return [];
  };
  const itemsOfApi = async (c: SpecConfig): Promise<Item[]> => {
    // A spec with springdoc groups is searched group by group.
    const { groups } = await ensureSpec(context, c.url);
    if (!groups || groups.length < 2) return itemsOf(c, c.url);
    const found = await Promise.all(
      groups.map((g) => itemsOf(c, g.url, g.name).catch(orFailed(`${c.name} · ${g.name}`)))
    );
    return found.flat();
  };

  const items = (await Promise.all(configs.map((c) => itemsOfApi(c).catch(orFailed(c.name))))).flat();
  if (failed.length) {
    vscode.window.showWarningMessage(
      vscode.l10n.t("Not searched because loading failed: {0}", failed.join(", "))
    );
  }
  const pick = await vscode.window.showQuickPick(items, {
    placeHolder: vscode.l10n.t("Search endpoints (method/path/summary)"),
    matchOnDescription: true,
    matchOnDetail: true,
  });
  if (pick) await openOperation(context, pick.node);
}
