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

export function storeSpec(url: string, res: ResolveResult): void {
  specCache.set(url, res);
  onSpecLoaded(url);
}

export async function ensureSpec(
  context: vscode.ExtensionContext,
  url: string,
  force = false
): Promise<ResolveResult> {
  if (!force && specCache.has(url)) return specCache.get(url)!;
  const res = await resolveSpec(url, { fetcher: specFetcher(context, url) });
  storeSpec(url, res);
  // springdoc groups: the primary group's spec is already here — its group node must not fetch it again.
  if (res.groups && res.groups.length > 1 && !specCache.has(res.specUrl)) {
    specCache.set(res.specUrl, { ...res, groups: undefined });
  }
  return res;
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
