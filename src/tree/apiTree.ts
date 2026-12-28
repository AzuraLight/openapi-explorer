import * as vscode from "vscode";
import { specEntries, type SpecConfig } from "../apis/registry";
import { hostOf } from "../apis/url";
import { readBasicAuthMap, readTokenMap } from "../auth/credentials";
import { groupByTag, listWebhooks } from "../spec/model";
import { getSchemas, type ResolveResult } from "../spec/specLoader";
import { ensureSpec } from "../spec/specStore";
import type { EndpointSummary } from "../types";

export const WEBHOOKS = "Webhooks"; // as in Swagger UI, not translated

export type Node = vscode.TreeItem & {
  _specUrl?: string;
  _tag?: string;
  _models?: boolean;
  _webhooks?: boolean;
  _specNode?: boolean;
  _kind?: "endpoint" | "webhook" | "model";
  _path?: string;
  _method?: string;
  _operationId?: string;
  _name?: string;
  _apiRoot?: boolean; // top-level node of a registered API
  _pendingKey?: string; // top-level "New API" being added (not saved yet)
};

export class SwaggerTreeProvider implements vscode.TreeDataProvider<Node> {
  private _onDidChange = new vscode.EventEmitter<Node | undefined | void>();
  readonly onDidChangeTreeData = this._onDidChange.event;

  // Keys of APIs being added; shown as "New API" nodes after the registered ones.
  pending: () => string[] = () => [];

  constructor(private context: vscode.ExtensionContext) {}

  refresh(): void {
    this._onDidChange.fire();
  }

  getTreeItem(item: Node): vscode.TreeItem {
    return item;
  }

  // Only top-level API nodes are revealed (after Add API); they have no parent.
  getParent(): Node | undefined {
    return undefined;
  }

  async getChildren(element?: Node): Promise<Node[]> {
    const configs = specEntries();
    if (!element) {
      const pending = this.pending().map((key) => {
        const n: Node = new vscode.TreeItem(vscode.l10n.t("New API"), vscode.TreeItemCollapsibleState.None);
        n.id = key;
        n.description = vscode.l10n.t("not saved");
        n.iconPath = new vscode.ThemeIcon("gear");
        n.contextValue = "pendingApi";
        n._pendingKey = key;
        n.command = { command: "swaggerViewer.openApiSettings", title: "open", arguments: [key] };
        return n;
      });
      return [...(await this.apiRoots(configs)), ...pending];
    }
    if (!configs.length) return [];
    return this.childrenOf(element);
  }

  private async apiRoots(configs: SpecConfig[]): Promise<Node[]> {
    // Each registered API (gateway) is a top-level node, like a root folder in the Explorer;
    // its right-click menu opens its settings.
    const basicMap = await readBasicAuthMap(this.context);
    const tokenMap = await readTokenMap(this.context);
    return configs.map((c) => {
      const host = hostOf(c.url);
      const cred = basicMap[host];
      const hasToken = !!tokenMap[host];
      const n: Node = new vscode.TreeItem(c.name, vscode.TreeItemCollapsibleState.Collapsed);
      const parts: string[] = [];
      if (c.name !== host) parts.push(host);
      if (hasToken) parts.push("🔑 Bearer");
      if (cred) parts.push(`🔑 ${cred.username}`);
      n.description = parts.join(" · ") || undefined;
      n.iconPath = new vscode.ThemeIcon("server");
      n.contextValue = "spec"; // package.json menus: viewItem =~ /^spec/
      const tip = [c.url];
      if (hasToken) tip.push("Bearer token");
      if (cred) tip.push(`Basic auth: ${cred.username}`);
      n.tooltip = tip.join("\n");
      n._specNode = true;
      n._specUrl = c.url;
      n._apiRoot = true;
      n.id = `api:${c.url}`; // stable identity so the node can be revealed after adding
      return n;
    });
  }

  private async childrenOf(element: Node): Promise<Node[]> {
    if (element._specNode && element._specUrl) return this.specChildren(element._specUrl);

    const url = element._specUrl;
    if (!url) return [];
    let res: ResolveResult;
    try {
      res = await ensureSpec(this.context, url);
    } catch (e: any) {
      console.error("[openapi-explorer] failed to load spec", url, e);
      return [failedNode(e)];
    }
    const spec = res.spec;

    if (element._models) {
      return Object.keys(getSchemas(spec)).map((name) => {
        const it: Node = new vscode.TreeItem(name, vscode.TreeItemCollapsibleState.None);
        it.iconPath = new vscode.ThemeIcon("symbol-class");
        it.contextValue = "model";
        it._specUrl = url;
        it._kind = "model";
        it._name = name;
        it.command = {
          command: "swaggerViewer.openOperation",
          title: "open",
          arguments: [it],
        };
        return it;
      });
    }
    if (element._webhooks) return listWebhooks(spec).map((e) => operationNode(url, e, "webhook", WEBHOOKS));
    const tag = element._tag;
    if (tag) return (groupByTag(spec).get(tag) || []).map((e) => operationNode(url, e, "endpoint", tag));
    return [];
  }

  // Tag/model nodes for a single spec (tags collapsed by default)
  private async specChildren(url: string): Promise<Node[]> {
    let res: ResolveResult;
    try {
      res = await ensureSpec(this.context, url);
    } catch (e: any) {
      return [failedNode(e)];
    }
    // springdoc groups: one node per group; each group node is itself a spec node for its own URL.
    if (res.groups && res.groups.length > 1) {
      return res.groups.map((g) => {
        const n: Node = new vscode.TreeItem(g.name, vscode.TreeItemCollapsibleState.Collapsed);
        n.iconPath = new vscode.ThemeIcon("folder-library");
        n.contextValue = "group";
        n.tooltip = g.url;
        n._specNode = true;
        n._specUrl = g.url;
        return n;
      });
    }
    const spec = res.spec;
    const nodes: Node[] = [];
    for (const [tag, eps] of groupByTag(spec)) {
      const t: Node = new vscode.TreeItem(tag, vscode.TreeItemCollapsibleState.Collapsed);
      t.contextValue = "tag";
      t.description = `${eps.length}`;
      t.iconPath = new vscode.ThemeIcon("symbol-namespace");
      t._tag = tag;
      t._specUrl = url;
      nodes.push(t);
    }
    // Between the tags and the models, as in Swagger UI.
    const webhookCount = listWebhooks(spec).length;
    if (webhookCount) {
      const w: Node = new vscode.TreeItem(WEBHOOKS, vscode.TreeItemCollapsibleState.Collapsed);
      w.description = `${webhookCount}`;
      w.iconPath = new vscode.ThemeIcon("symbol-event");
      w._webhooks = true;
      w._specUrl = url;
      nodes.push(w);
    }
    const modelCount = Object.keys(getSchemas(spec)).length;
    if (modelCount) {
      const m: Node = new vscode.TreeItem("Models", vscode.TreeItemCollapsibleState.Collapsed);
      m.description = `${modelCount}`;
      m.iconPath = new vscode.ThemeIcon("symbol-structure");
      m._models = true;
      m._specUrl = url;
      nodes.push(m);
    }
    return nodes;
  }
}

// An endpoint (listed under `tag`) or a webhook; also what a search result opens.
export function operationNode(
  specUrl: string,
  e: EndpointSummary,
  kind: "endpoint" | "webhook",
  tag: string
): Node {
  const it: Node = new vscode.TreeItem(`${e.method} ${e.path}`, vscode.TreeItemCollapsibleState.None);
  it.tooltip = e.summary;
  it.description = e.summary;
  it.iconPath = methodIcon(e.method);
  // package.json menus: webhooks have no copy commands; TRACE has no fetch/axios ones (fetch refuses it —
  // https://fetch.spec.whatwg.org/#forbidden-method — and axios has no trace()).
  it.contextValue = kind === "endpoint" && e.method === "TRACE" ? "endpointTrace" : kind;
  it._specUrl = specUrl;
  it._kind = kind;
  it._path = e.path;
  it._method = e.method;
  it._tag = tag;
  it._operationId = e.operationId;
  it.command = { command: "swaggerViewer.openOperation", title: "open", arguments: [it] };
  return it;
}

// Select and expand the node of the registered API whose URL matches.
export async function revealApi(
  provider: SwaggerTreeProvider,
  treeView: vscode.TreeView<Node>,
  matches: (url: string) => boolean
): Promise<void> {
  const node = (await provider.getChildren()).find((n) => n._apiRoot && n._specUrl && matches(n._specUrl));
  if (node) await treeView.reveal(node, { select: true, focus: false, expand: true });
}

function failedNode(e: any): Node {
  const it: Node = new vscode.TreeItem(vscode.l10n.t("Failed to load"), vscode.TreeItemCollapsibleState.None);
  it.tooltip = e?.message ?? String(e);
  it.iconPath = new vscode.ThemeIcon("error");
  return it;
}

function methodIcon(method: string): vscode.ThemeIcon {
  const map: Record<string, vscode.ThemeIcon> = {
    GET: new vscode.ThemeIcon("arrow-down", new vscode.ThemeColor("charts.blue")),
    POST: new vscode.ThemeIcon("add", new vscode.ThemeColor("charts.green")),
    PUT: new vscode.ThemeIcon("arrow-up", new vscode.ThemeColor("charts.orange")),
    PATCH: new vscode.ThemeIcon("edit", new vscode.ThemeColor("charts.yellow")),
    DELETE: new vscode.ThemeIcon("trash", new vscode.ThemeColor("charts.red")),
  };
  return map[method] || new vscode.ThemeIcon("symbol-method");
}
