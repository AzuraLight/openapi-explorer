// Registered APIs: reading and writing swaggerViewer.specs / swaggerViewer.url.
import * as vscode from "vscode";
import { hostOf, sameUrl } from "./url";

export interface SpecConfig {
  name: string;
  url: string;
}

// Save to Workspace settings if a workspace is open, otherwise Global (user) settings.
// (Writing Workspace settings fails in a window opened without a folder)
function configTarget(): vscode.ConfigurationTarget {
  return vscode.workspace.workspaceFolders?.length
    ? vscode.ConfigurationTarget.Workspace
    : vscode.ConfigurationTarget.Global;
}

// A registered API and where it is stored, so edits go back to the same place.
interface SpecEntry extends SpecConfig {
  source: "specs" | "url"; // swaggerViewer.specs[], or the legacy single swaggerViewer.url
  target: vscode.ConfigurationTarget;
}

// Scope that holds a setting: workspace if it is set there, otherwise user settings.
function scopeOf(key: "specs" | "url"): vscode.ConfigurationTarget {
  const i = vscode.workspace.getConfiguration("swaggerViewer").inspect(key);
  return i?.workspaceValue !== undefined
    ? vscode.ConfigurationTarget.Workspace
    : vscode.ConfigurationTarget.Global;
}

const legacyUrl = () => (vscode.workspace.getConfiguration("swaggerViewer").get<string>("url") || "").trim();

// Registered APIs: the legacy `url` (kept as is, never rewritten automatically) followed by `specs`.
// Before 1.3.0 `url` was hidden as soon as `specs` had an entry.
// The URL identifies an API: of several entries with the same one, the first counts, and updateEntry edits
// that one and drops the others. Two tree nodes with one id would make VS Code drop the first.
export function specEntries(): SpecEntry[] {
  const cfg = vscode.workspace.getConfiguration("swaggerViewer");
  const specs = (cfg.get<SpecConfig[]>("specs") || [])
    .filter((s) => s && s.url)
    .filter((s, i, all) => all.findIndex((x) => sameUrl(x.url, s.url)) === i);
  const out: SpecEntry[] = [];
  const url = legacyUrl();
  if (url && !specs.some((s) => sameUrl(s.url, url)))
    out.push({ name: hostOf(url), url, source: "url", target: scopeOf("url") });
  const target = scopeOf("specs");
  for (const s of specs) out.push({ name: s.name || hostOf(s.url), url: s.url, source: "specs", target });
  return out;
}

export const apisOnHost = (host: string): SpecConfig[] => specEntries().filter((e) => hostOf(e.url) === host);

// Change (or remove, when `change` returns null) the API registered under `url`, in its own scope.
// Renaming/editing the legacy `url` entry moves it into `specs` (first position) and clears `url`.
export async function updateEntry(
  url: string,
  change: (e: SpecConfig) => SpecConfig | null
): Promise<boolean> {
  const entry = specEntries().find((e) => e.url === url);
  if (!entry) return false;
  const cfg = vscode.workspace.getConfiguration("swaggerViewer");
  const next = change({ name: entry.name, url: entry.url });
  const specsIn = (t: vscode.ConfigurationTarget): SpecConfig[] => {
    const i = cfg.inspect<SpecConfig[]>("specs");
    return [...((t === vscode.ConfigurationTarget.Workspace ? i?.workspaceValue : i?.globalValue) || [])];
  };
  if (entry.source === "url") {
    if (next) {
      const specs = specsIn(entry.target);
      specs.unshift(next);
      await cfg.update("specs", specs, entry.target);
    }
    await cfg.update("url", undefined, entry.target);
    return true;
  }
  const specs = specsIn(entry.target);
  const idx = specs.findIndex((s) => s && s.url === url);
  if (idx < 0) return false;
  // Hidden entries of the same API must not come up in its place.
  const kept = specs.flatMap((s, i) => {
    if (i === idx) return next ? [next] : [];
    return s?.url && sameUrl(s.url, url) ? [] : [s];
  });
  const legacy = legacyUrl();
  if (legacy && sameUrl(legacy, url)) await cfg.update("url", undefined, scopeOf("url"));
  await cfg.update("specs", kept, entry.target);
  return true;
}

// Add an API where the list already lives; only an empty list goes to the default scope.
export async function appendSpec(entry: SpecConfig): Promise<void> {
  const cfg = vscode.workspace.getConfiguration("swaggerViewer");
  const i = cfg.inspect<SpecConfig[]>("specs");
  const target =
    i?.workspaceValue !== undefined
      ? vscode.ConfigurationTarget.Workspace
      : i?.globalValue !== undefined
        ? vscode.ConfigurationTarget.Global
        : configTarget();
  const current =
    (target === vscode.ConfigurationTarget.Workspace ? i?.workspaceValue : i?.globalValue) || [];
  await cfg.update("specs", [...current, entry], target);
}
