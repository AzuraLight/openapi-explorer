import * as vscode from "vscode";
import { specEntries } from "./apis/registry";
import { migrateLegacyToken } from "./auth/credentials";
import { copyForNode } from "./codegen/copyCode";
import { clearHttpCaches } from "./network/http";
import { buildHttpOptions } from "./network/httpOptions";
import { searchEndpoints } from "./search/searchEndpoints";
import { createApiSettings } from "./settings/apiSettings";
import { clearCache } from "./spec/specLoader";
import { ensureSpec, specCache } from "./spec/specStore";
import { watchSpecFiles } from "./spec/specWatcher";
import { openOperation } from "./swaggerUi/openOperation";
import { openSwaggerUi } from "./swaggerUi/swaggerUi";
import { SwaggerTreeProvider, type Node } from "./tree/apiTree";
import { pickSpecUrl } from "./tree/pickSpecUrl";

// ---------------- Activation ----------------
export function activate(context: vscode.ExtensionContext): void {
  const provider = new SwaggerTreeProvider(context);
  const treeView = vscode.window.createTreeView("swaggerExplorer", { treeDataProvider: provider });
  // Everything (Refresh, connection settings changed): specs, HTTP agents and CA files.
  const resetCaches = () => {
    specCache.clear();
    clearCache();
    clearHttpCaches();
    provider.refresh();
  };
  // Only some APIs (one saved or removed, or credentials of one host changed): the others keep their
  // loaded specs. A springdoc API also forgets its groups.
  const forgetApis = (urls: string[]) => {
    for (const url of urls) {
      const r = specCache.get(url);
      for (const g of r?.groups || []) {
        specCache.delete(g.url);
        clearCache(g.url);
      }
      specCache.delete(url);
      clearCache(url);
    }
    provider.refresh();
  };
  const releaseWatchers = watchSpecFiles(context, forgetApis);
  const { openSettings, addSpecFile, addApi, apiNodeOf, apiSettings, removeApi } = createApiSettings({
    context,
    provider,
    treeView,
    resetCaches,
    forgetApis,
    releaseWatchers,
  });

  context.subscriptions.push(
    treeView,
    vscode.commands.registerCommand("swaggerViewer.addApi", () => addApi()),
    vscode.commands.registerCommand("swaggerViewer.addSpecFile", (uri?: vscode.Uri) => addSpecFile(uri)),
    vscode.commands.registerCommand("swaggerViewer.apiSettings", (arg?: Node) => apiSettings(arg)),
    vscode.commands.registerCommand("swaggerViewer.renameApi", (arg?: Node) => apiSettings(arg, "name")),
    vscode.commands.registerCommand("swaggerViewer.removeApi", (arg?: Node) => removeApi(arg)),
    vscode.commands.registerCommand("swaggerViewer.copyApiUrl", async (arg?: Node) => {
      const n = apiNodeOf(arg);
      if (n?._specUrl) await vscode.env.clipboard.writeText(n._specUrl);
    }),
    vscode.commands.registerCommand("swaggerViewer.openApiSettings", (key: string) => openSettings(key)),

    vscode.commands.registerCommand("swaggerViewer.openOperation", (node: Node) =>
      openOperation(context, node)
    ),
    vscode.commands.registerCommand("swaggerViewer.copyTs", (node: Node) => copyForNode(context, node, "ts")),
    vscode.commands.registerCommand("swaggerViewer.copyFetch", (node: Node) =>
      copyForNode(context, node, "fetch")
    ),
    vscode.commands.registerCommand("swaggerViewer.copyAxios", (node: Node) =>
      copyForNode(context, node, "axios")
    ),
    vscode.commands.registerCommand("swaggerViewer.copyCurl", (node: Node) =>
      copyForNode(context, node, "curl")
    ),

    vscode.commands.registerCommand("swaggerViewer.refresh", async () => {
      resetCaches();
      vscode.window.showInformationMessage(vscode.l10n.t("Swagger refreshed."));
    }),

    vscode.commands.registerCommand("swaggerViewer.openInBrowser", async (arg?: Node) => {
      const url = await pickSpecUrl(arg);
      if (url) vscode.env.openExternal(vscode.Uri.parse(url));
    }),

    vscode.commands.registerCommand("swaggerViewer.openSwaggerUI", async (arg?: Node) => {
      const url = await pickSpecUrl(arg);
      if (!url) return;
      try {
        const res = await ensureSpec(context, url);
        const httpOptions = () => buildHttpOptions(context, res.specUrl);
        openSwaggerUi(context, res.spec, res.spec.info?.title || "Swagger UI", res.specUrl, httpOptions);
      } catch (e: any) {
        vscode.window.showErrorMessage(
          vscode.l10n.t("Failed to open Swagger UI: {0}", e?.message ?? String(e))
        );
      }
    }),

    vscode.commands.registerCommand("swaggerViewer.search", () => searchEndpoints(context)),

    // Credentials live in the API settings tab; these open it on the auth section.
    vscode.commands.registerCommand("swaggerViewer.setToken", (arg?: Node) =>
      apiSettings(arg, "auth", "bearer")
    ),
    vscode.commands.registerCommand("swaggerViewer.setBasicAuth", (arg?: Node) =>
      apiSettings(arg, "auth", "basic")
    ),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (!e.affectsConfiguration("swaggerViewer")) return;
      // Connection settings apply to every API: reload all. Otherwise only the API list changed
      // (add/rename/remove): forget the APIs that are gone and keep the rest.
      const connection = ["headers", "strictSSL", "caCertPath", "proxy"].some((k) =>
        e.affectsConfiguration(`swaggerViewer.${k}`)
      );
      if (connection) return resetCaches();
      const live = new Set(specEntries().map((x) => x.url));
      for (const u of live) for (const g of specCache.get(u)?.groups || []) live.add(g.url);
      forgetApis([...specCache.keys()].filter((u) => !live.has(u)));
      releaseWatchers();
    })
  );

  // Fire-and-forget: may wait on the user's choice, must not block activation.
  // Several APIs: open the first one's settings on the auth section, where every API's tab offers
  // "Use for this API" while the legacy token is unassigned (no host picker).
  migrateLegacyToken(context, resetCaches, async () => {
    const first = specEntries()[0];
    if (first) await openSettings(first.url, "auth", "bearer");
  }).catch((e) => console.error("[openapi-explorer] legacy token migration failed", e));
}

export function deactivate(): void {
  /* no-op */
}
