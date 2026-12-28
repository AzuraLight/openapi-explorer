// Loaded specs, and loading one with its API's credentials.
import * as vscode from "vscode";
import { hostOf, isFileUrl } from "../apis/url";
import type { Credentials } from "../auth/credentials";
import { createHttpFetcher } from "../network/http";
import { buildHttpOptions } from "../network/httpOptions";
import type { Fetcher } from "../types";
import { withFiles } from "./fileFetcher";
import { resolveSpec, type ResolveResult } from "./specLoader";

// Cache of loaded specs (keyed by input URL)
export const specCache = new Map<string, ResolveResult>();

// Called after a spec is (re)loaded (set by activate: watches a local spec file).
let onSpecLoaded = (_url: string): void => {};
export function setOnSpecLoaded(f: (url: string) => void): void {
  onSpecLoaded = f;
}

// URLs of springdoc groups seen so far, which are specs themselves. Kept when specs are forgotten: a group
// that no longer answers must not be replaced by what discovery finds from its URL (another group).
const groupUrls = new Set<string>();

// Loads that are running (keyed by input URL): whoever needs the same spec meanwhile waits for that one.
const loading = new Map<string, Promise<ResolveResult>>();

export function storeSpec(url: string, res: ResolveResult): void {
  loading.delete(url);
  specCache.set(url, res);
  for (const g of res.groups || []) groupUrls.add(g.url);
  // springdoc groups: the primary group's spec is already here — its group node must not fetch it again.
  if (res.groups && res.groups.length > 1 && !specCache.has(res.specUrl)) {
    specCache.set(res.specUrl, { ...res, groups: undefined });
  }
  onSpecLoaded(url);
}

// URLs of the specs that are loaded or being loaded.
export const knownSpecUrls = (): string[] => [...specCache.keys(), ...loading.keys()];

// Forget these specs (a springdoc API also forgets its groups), or all of them. A load that is still
// running was started with the old settings: its result is not kept.
export function forgetSpecs(urls: string[] = knownSpecUrls()): void {
  for (const url of urls) {
    for (const u of [url, ...(specCache.get(url)?.groups || []).map((g) => g.url)]) {
      specCache.delete(u);
      loading.delete(u);
    }
  }
}

export async function ensureSpec(
  context: vscode.ExtensionContext,
  url: string,
  force = false
): Promise<ResolveResult> {
  if (!force) {
    const known = specCache.get(url) ?? loading.get(url);
    if (known) return known;
  }
  const load = resolveSpec(url, { fetcher: specFetcher(context, url), isSpec: groupUrls.has(url) });
  loading.set(url, load);
  // What replaced this load while it was running (Refresh, saved settings), if anything did.
  const newer = () => (loading.get(url) === load ? undefined : (specCache.get(url) ?? loading.get(url)));
  try {
    const res = await load;
    if (loading.get(url) !== load) return newer() ?? res;
    storeSpec(url, res);
    return res;
  } catch (e) {
    const replaced = newer();
    if (replaced) return replaced;
    throw e;
  } finally {
    if (loading.get(url) === load) loading.delete(url);
  }
}

// ensureSpec for a command: a failure is shown to the user and returns undefined.
export async function loadSpecOrReport(
  context: vscode.ExtensionContext,
  url: string
): Promise<ResolveResult | undefined> {
  try {
    return await ensureSpec(context, url);
  } catch (e: any) {
    vscode.window.showErrorMessage(vscode.l10n.t("Failed to load spec: {0}", e?.message ?? String(e)));
    return undefined;
  }
}

// Spec fetcher for one API: every request carries the credential of its own host, so a docs page or
// swagger-config that points at another host does not receive this host's token.
// `override` (settings tab Test/Save) replaces the stored credential for the API's own host only.
export function specFetcher(
  context: vscode.ExtensionContext,
  apiUrl: string,
  override?: Credentials
): Fetcher {
  const apiHost = hostOf(apiUrl);
  // Local files are read only for an API that is itself a local file (src/spec/fileFetcher.ts).
  return withFiles(async (u) => {
    const own = override && hostOf(u) === apiHost ? override : undefined;
    return createHttpFetcher(await buildHttpOptions(context, u, own))(u);
  }, isFileUrl(apiUrl));
}
