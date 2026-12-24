// Local spec files: reload an API when its file changes.
import * as vscode from "vscode";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { specEntries } from "../apis/registry";
import { buildHttpOptions } from "../network/httpOptions";
import { openSwaggerUi, shownSpecUrl } from "../swaggerUi/swaggerUi";
import { isFileUrl } from "./fileFetcher";
import { ensureSpec, setOnSpecLoaded } from "./specStore";

// Returns releaseWatchers.
export function watchSpecFiles(
  context: vscode.ExtensionContext,
  forgetApis: (urls: string[]) => void
): () => void {
  // ---- local spec files: watch the file of each loaded file API ----
  // A change reloads that API and redraws the Swagger UI if it shows it. One save often fires several
  // events: they are handled once. Watching outside the workspace needs a RelativePattern with a base
  // folder (https://code.visualstudio.com/api/references/vscode-api#workspace.createFileSystemWatcher).
  const watchers = new Map<string, vscode.FileSystemWatcher>();
  const changed = new Set<string>();
  let changeTimer: ReturnType<typeof setTimeout> | undefined;
  const reloadChanged = async () => {
    changeTimer = undefined;
    const urls = [...changed];
    changed.clear();
    forgetApis(urls);
    const shown = shownSpecUrl();
    if (!urls.includes(shown)) return;
    try {
      const res = await ensureSpec(context, shown);
      if (shownSpecUrl() !== shown) return;
      openSwaggerUi(
        context,
        res.spec,
        res.spec.info?.title || "Swagger UI",
        res.specUrl,
        await buildHttpOptions(context, res.specUrl)
      );
    } catch (e: any) {
      vscode.window.showErrorMessage(
        vscode.l10n.t("Failed to open Swagger UI: {0}", e?.message ?? String(e))
      );
    }
  };
  setOnSpecLoaded((url) => {
    if (!isFileUrl(url) || watchers.has(url)) return;
    let file: string;
    try {
      file = fileURLToPath(url);
    } catch {
      return;
    }
    // The pattern is a glob: a name with glob characters is watched through "*" and filtered to this file.
    const name = path.basename(file);
    const globby = /[[\]{}*?]/.test(name);
    const watcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(vscode.Uri.file(path.dirname(file)), globby ? "*" : name)
    );
    const fire = (uri?: vscode.Uri) => {
      if (globby && uri?.fsPath !== file) return;
      changed.add(url);
      if (changeTimer) clearTimeout(changeTimer);
      changeTimer = setTimeout(() => void reloadChanged(), 150);
    };
    watcher.onDidChange(fire);
    watcher.onDidCreate(fire);
    watcher.onDidDelete(fire);
    watchers.set(url, watcher);
  });
  // APIs that are gone (removed, or the list changed) release their watchers.
  const releaseWatchers = () => {
    const live = new Set(specEntries().map((e) => e.url));
    for (const [url, w] of watchers) {
      if (live.has(url)) continue;
      w.dispose();
      watchers.delete(url);
    }
  };
  context.subscriptions.push({
    dispose: () => {
      if (changeTimer) clearTimeout(changeTimer);
      watchers.forEach((w) => w.dispose());
    },
  });
  return releaseWatchers;
}
