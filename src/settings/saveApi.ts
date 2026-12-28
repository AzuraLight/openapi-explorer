// Test Connection and Save of the "API settings" tab.
import * as vscode from "vscode";
import { apisOnHost, appendSpec, specEntries, updateEntry } from "../apis/registry";
import { hostOf, isFileSpecUrl, isFileUrl, isHttpUrl, sameUrl } from "../apis/url";
import {
  dropUnusedCredentials,
  readCredentials,
  writeCredentials,
  type Credentials,
} from "../auth/credentials";
import { listEndpoints } from "../spec/model";
import { LoginRequiredError, resolveSpec, type ResolveResult } from "../spec/specLoader";
import { specFetcher, storeSpec } from "../spec/specStore";
import type { CancelSignal, SettingsData, SettingsInit } from "./apiSettingsPanel";

type Post = (m: object) => void;

// What the settings form asks for, merged with what is saved for the API (`saved`): an empty secret
// field keeps the saved value unless the tab marked it for deletion.
function wantedCreds(data: SettingsData, saved: Credentials): Credentials {
  if (data.auth === "bearer") return { token: data.token || (data.deleteToken ? undefined : saved.token) };
  if (data.auth === "basic") {
    const keep = data.deletePassword ? "" : saved.basic?.password || "";
    return { basic: { username: data.username, password: data.password || keep } };
  }
  return {};
}

// Credentials the form starts from: those of the API's ORIGINAL host, so changing the URL to another
// host carries them over instead of silently reading the new host's (usually empty) ones.
const baseCreds = (context: vscode.ExtensionContext, init: SettingsInit) =>
  readCredentials(context, hostOf(init.isNew ? "" : init.url));

// Look for the spec with the given credentials, without touching stored secrets or caches — so a
// test or a save in progress never changes what other requests and tabs see.
async function scanWith(
  context: vscode.ExtensionContext,
  url: string,
  creds: Credentials
): Promise<{ res?: ResolveResult; error?: Error }> {
  try {
    return { res: await resolveSpec(url, { fetcher: specFetcher(context, url, creds) }) };
  } catch (e: any) {
    return { error: e instanceof Error ? e : new Error(String(e)) };
  }
}

const errorStatus = (text: string) => ({ type: "status", kind: "error", text });
const busyStatus = (url: string) => ({
  type: "status",
  kind: "busy",
  text: vscode.l10n.t("Looking for an OpenAPI spec at {0}…", url),
});
const scanErrorStatus = (url: string, error: Error) => ({
  ...errorStatus(
    error instanceof LoginRequiredError
      ? vscode.l10n.t("{0} requires a login. Choose Bearer token or Username & password.", url)
      : vscode.l10n.t("No OpenAPI spec found at {0}.", url)
  ),
  detail: error.message,
  actions: ["saveAnyway"],
});

// Form checks shared by Test Connection and Save; returns an error message or undefined.
async function invalid(
  context: vscode.ExtensionContext,
  init: SettingsInit,
  data: SettingsData
): Promise<string | undefined> {
  if (!isHttpUrl(data.url) && !isFileSpecUrl(data.url))
    return vscode.l10n.t("Enter an http(s) or file:// URL");
  if (data.auth === "basic" && !data.username) return vscode.l10n.t("Enter a username");
  // Bearer with nothing to send is a mistake — unless the saved token was deliberately deleted.
  if (
    data.auth === "bearer" &&
    !data.deleteToken &&
    !wantedCreds(data, await baseCreds(context, init)).token
  ) {
    return vscode.l10n.t("Enter a token");
  }
  return undefined;
}

function duplicateError(init: SettingsInit, url: string): string | undefined {
  const dup = specEntries().some((e) => sameUrl(e.url, url) && (init.isNew || !sameUrl(e.url, init.key)));
  return dup ? vscode.l10n.t("This API is already registered: {0}", url) : undefined;
}

export async function testConnection(
  context: vscode.ExtensionContext,
  init: SettingsInit,
  data: SettingsData,
  post: Post
): Promise<void> {
  const bad = await invalid(context, init, data);
  if (bad) return post(errorStatus(bad));
  post(busyStatus(data.url));
  const { res, error } = await scanWith(context, data.url, wantedCreds(data, await baseCreds(context, init)));
  if (error) return post(scanErrorStatus(data.url, error));
  const count = listEndpoints(res!.spec).length;
  post({
    type: "status",
    kind: "ok",
    text: vscode.l10n.t(
      "Connected: {0} — {1} endpoints",
      res!.spec.info?.title || hostOf(data.url),
      String(count)
    ),
  });
}

// Returns true when the API was saved.
export async function saveApi(
  deps: {
    context: vscode.ExtensionContext;
    onAdded: () => void; // a new API is in the settings now
    forgetApis: (urls: string[]) => void;
  },
  init: SettingsInit,
  data: SettingsData,
  anyway: boolean,
  post: Post,
  signal: CancelSignal
): Promise<boolean> {
  const { context } = deps;
  const fail = (text: string) => (post(errorStatus(text)), false);
  const bad = (await invalid(context, init, data)) ?? duplicateError(init, data.url);
  if (bad) return fail(bad);
  const creds = wantedCreds(data, await baseCreds(context, init));
  let res: ResolveResult | undefined;
  if (!anyway) {
    post(busyStatus(data.url));
    const r = await scanWith(context, data.url, creds);
    if (signal.cancelled) return false;
    if (r.error) return (post(scanErrorStatus(data.url, r.error)), false);
    res = r.res;
  }
  // Re-check right before writing: the scan took time, things may have changed meanwhile.
  if (signal.cancelled) return false;
  const dup = duplicateError(init, data.url);
  if (dup) return fail(dup);
  const original = init.isNew ? undefined : init.key;
  if (original && !specEntries().some((e) => e.url === original)) {
    return fail(vscode.l10n.t("This API was removed from the settings meanwhile."));
  }

  const name = data.name || res?.spec.info?.title || (init.isNew ? hostOf(data.url) : init.name);
  if (original) {
    await updateEntry(original, () => ({ name, url: data.url }));
  } else {
    await appendSpec({ name, url: data.url });
    deps.onAdded();
  }
  const host = hostOf(data.url);
  // A local file has no host to hold credentials.
  if (!isFileUrl(data.url)) await writeCredentials(context, host, creds);
  if (original && hostOf(original) !== host) await dropUnusedCredentials(context, original);
  // Only this API and those sharing its (old/new) host's credentials are reloaded; the spec just
  // scanned with these settings is kept instead of being downloaded again.
  deps.forgetApis([
    ...new Set([
      ...(original ? [original] : []),
      data.url,
      ...[...apisOnHost(host), ...(original ? apisOnHost(hostOf(original)) : [])].map((e) => e.url),
    ]),
  ]);
  if (res) storeSpec(data.url, res);
  return true;
}
