import * as vscode from "vscode";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { specEntries } from "../apis/registry";
import { isFileUrl } from "../apis/url";
import { setOnSpecLoaded } from "./specStore";

// Watches the file of each loaded local-file API and reports the changed APIs. Returns releaseWatchers.
export function watchSpecFiles(
  context: vscode.ExtensionContext,
  onChanged: (urls: string[]) => void
): () => void {
  // One save often fires several events: they are reported once. Watching outside the workspace needs a
  // RelativePattern with a base folder
  // (https://code.visualstudio.com/api/references/vscode-api#workspace.createFileSystemWatcher).
  const watchers = new Map<string, vscode.FileSystemWatcher>();
  const changed = new Set<string>();
  let changeTimer: ReturnType<typeof setTimeout> | undefined;
  const reportChanged = () => {
    changeTimer = undefined;
    const urls = [...changed];
    changed.clear();
    onChanged(urls);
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
      changeTimer = setTimeout(reportChanged, 150);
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
