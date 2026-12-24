// Adding, editing and removing APIs: what the "API settings" tab and the API menu items do.
import * as vscode from "vscode";
import * as path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { appendSpec, hostOf, isFileSpecUrl, isHttpUrl, specEntries, updateEntry } from "../apis/registry";
import {
  assignLegacyToken,
  LEGACY_TOKEN_KEY,
  migrateLegacyToken,
  readBasicAuthMap,
  readTokenMap,
  registeredHosts,
  writeBasicAuthMap,
  writeTokenMap,
  type BasicCredential,
} from "../auth/credentials";
import { isFileUrl } from "../spec/fileFetcher";
import { listEndpoints } from "../spec/model";
import { resolveSpec, type ResolveResult } from "../spec/specLoader";
import { ensureSpec, specCache, specFetcher } from "../spec/specStore";
import type { Node, SwaggerTreeProvider } from "../tree/apiTree";
import { pickSpecUrl } from "../tree/pickSpecUrl";
import { ApiSettingsPanels, type AuthKind, type SettingsData, type SettingsInit } from "./apiSettingsPanel";

export interface ApiSettingsDeps {
  context: vscode.ExtensionContext;
  provider: SwaggerTreeProvider;
  treeView: vscode.TreeView<Node>;
  resetCaches: () => void;
  forgetApis: (urls: string[]) => void;
  releaseWatchers: () => void;
}

export function createApiSettings(deps: ApiSettingsDeps) {
  const { context, provider, treeView, resetCaches, forgetApis, releaseWatchers } = deps;
  const apisOnHost = (host: string) =>
    specEntries()
      .filter((e) => hostOf(e.url) === host)
      .map((e) => e.url);

  // ---- credentials of a host ----
  type Creds = { token?: string; basic?: BasicCredential };
  async function credsOf(host: string): Promise<Creds> {
    return { token: (await readTokenMap(context))[host], basic: (await readBasicAuthMap(context))[host] };
  }
  async function writeCreds(host: string, c: Creds): Promise<void> {
    const tokens = await readTokenMap(context);
    const basics = await readBasicAuthMap(context);
    if (c.token) tokens[host] = c.token;
    else delete tokens[host];
    if (c.basic) basics[host] = c.basic;
    else delete basics[host];
    await writeTokenMap(context, tokens);
    await writeBasicAuthMap(context, basics);
  }
  // What the settings form asks for, merged with what is saved for the API (`saved`): an empty secret
  // field keeps the saved value unless the tab marked it for deletion.
  function wantedCreds(data: SettingsData, saved: Creds): Creds {
    if (data.auth === "bearer") return { token: data.token || (data.deleteToken ? undefined : saved.token) };
    if (data.auth === "basic") {
      const keep = data.deletePassword ? "" : saved.basic?.password || "";
      return { basic: { username: data.username, password: data.password || keep } };
    }
    return {};
  }

  // Look for the spec with the given credentials, without touching stored secrets or caches — so a
  // test or a save in progress never changes what other requests and tabs see.
  async function scanWith(url: string, creds: Creds): Promise<{ res?: ResolveResult; error?: Error }> {
    try {
      return { res: await resolveSpec(url, { force: true, fetcher: specFetcher(context, url, creds) }) };
    } catch (e: any) {
      return { error: e instanceof Error ? e : new Error(String(e)) };
    }
  }

  // URLs compare equal regardless of a trailing slash.
  const sameUrl = (a: string, b: string) => a.replace(/\/+$/, "") === b.replace(/\/+$/, "");
  const otherApisOnHost = (host: string, exceptUrl?: string) =>
    specEntries().filter((e) => hostOf(e.url) === host && (!exceptUrl || !sameUrl(e.url, exceptUrl)));

  // ---- the "API settings" tab (editor area) ----
  const pendingApis = new Map<string, number>(); // "new:<n>" → n, APIs being added (not saved yet)
  const drafts = new Map<string, SettingsData>(); // unsaved forms of closed settings tabs, by API URL
  let pendingSeq = 0;
  provider.pending = () => [...pendingApis.keys()];

  function settingsError(url: string, error: Error) {
    const login = /Login required/.test(error.message);
    return {
      type: "status",
      kind: "error",
      text: login
        ? vscode.l10n.t("{0} requires a login. Choose Bearer token or Username & password.", url)
        : vscode.l10n.t("No OpenAPI spec found at {0}.", url),
      detail: error.message,
      actions: ["saveAnyway"],
    };
  }
  const errorStatus = (text: string) => ({ type: "status", kind: "error", text });
  const busyStatus = (url: string) => ({
    type: "status",
    kind: "busy",
    text: vscode.l10n.t("Looking for an OpenAPI spec at {0}…", url),
  });

  // Credentials the form starts from: those of the API's ORIGINAL host, so changing the URL to another
  // host carries them over instead of silently reading the new host's (usually empty) ones.
  const baseCreds = (init: SettingsInit) => credsOf(hostOf(init.isNew ? "" : init.url));

  // Form checks shared by Test Connection and Save; returns an error message or undefined.
  async function invalid(init: SettingsInit, data: SettingsData): Promise<string | undefined> {
    if (!isHttpUrl(data.url) && !isFileSpecUrl(data.url))
      return vscode.l10n.t("Enter an http(s) or file:// URL");
    if (data.auth === "basic" && !data.username) return vscode.l10n.t("Enter a username");
    // Bearer with nothing to send is a mistake — unless the saved token was deliberately deleted.
    if (data.auth === "bearer" && !data.deleteToken && !wantedCreds(data, await baseCreds(init)).token) {
      return vscode.l10n.t("Enter a token");
    }
    return undefined;
  }
  const duplicateOf = (init: SettingsInit, url: string) =>
    specEntries().find((e) => sameUrl(e.url, url) && (init.isNew || !sameUrl(e.url, init.key)));

  const settings = new ApiSettingsPanels({
    async test(init, data, post) {
      const bad = await invalid(init, data);
      if (bad) return post(errorStatus(bad));
      post(busyStatus(data.url));
      const { res, error } = await scanWith(data.url, wantedCreds(data, await baseCreds(init)));
      if (error) return post(settingsError(data.url, error));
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
    },

    async save(init, data, anyway, post, signal) {
      const bad = await invalid(init, data);
      if (bad) return (post(errorStatus(bad)), false);
      if (duplicateOf(init, data.url)) {
        return (post(errorStatus(vscode.l10n.t("This API is already registered: {0}", data.url))), false);
      }
      const creds = wantedCreds(data, await baseCreds(init));
      let res: ResolveResult | undefined;
      if (!anyway) {
        post(busyStatus(data.url));
        const r = await scanWith(data.url, creds);
        if (signal.cancelled) return false;
        if (r.error) return (post(settingsError(data.url, r.error)), false);
        res = r.res;
      }
      // Re-check right before writing: the scan took time, things may have changed meanwhile.
      if (signal.cancelled) return false;
      if (duplicateOf(init, data.url)) {
        return (post(errorStatus(vscode.l10n.t("This API is already registered: {0}", data.url))), false);
      }
      const original = init.isNew ? undefined : init.key;
      if (original && !specEntries().some((e) => e.url === original)) {
        return (post(errorStatus(vscode.l10n.t("This API was removed from the settings meanwhile."))), false);
      }

      const name = data.name || res?.spec.info?.title || (init.isNew ? hostOf(data.url) : init.name);
      if (original) {
        await updateEntry(original, () => ({ name, url: data.url }));
      } else {
        await appendSpec({ name, url: data.url });
        pendingApis.delete(init.key);
      }
      // Credentials: written for the (new) host. Moving to another host leaves the old host's
      // credentials only if another API still uses that host.
      const host = hostOf(data.url);
      // A local file has no host to hold credentials.
      if (!isFileUrl(data.url)) await writeCreds(host, creds);
      if (original && hostOf(original) !== host && otherApisOnHost(hostOf(original)).length === 0) {
        await writeCreds(hostOf(original), {});
      }
      drafts.delete(init.key);
      // Only this API and those sharing its (old/new) host's credentials are reloaded; the spec just
      // scanned with these settings is kept instead of being downloaded again.
      forgetApis([
        ...new Set([
          ...(original ? [original] : []),
          data.url,
          ...apisOnHost(host),
          ...(original ? apisOnHost(hostOf(original)) : []),
        ]),
      ]);
      if (res) specCache.set(data.url, res);
      // The first API was just added: a legacy token now has exactly one host to move to.
      if (registeredHosts().length === 1) void migrateLegacyToken(context, resetCaches, async () => {});
      const node = (await provider.getChildren()).find((n) => n._specUrl === data.url && n._apiRoot);
      if (node) await treeView.reveal(node, { select: true, focus: false, expand: true });
      return true;
    },

    async useLegacy(init, post) {
      const host = hostOf(init.url);
      if (!(await assignLegacyToken(context, [host], true))) return undefined;
      forgetApis(apisOnHost(host));
      // Every other open tab stops offering it.
      settings.updateAll((i) => (i.key === init.key ? undefined : { legacyToken: false }));
      post({ type: "status", kind: "ok", text: vscode.l10n.t("The saved token is now used for {0}.", host) });
      return { auth: "bearer", hasToken: true, legacyToken: false };
    },

    closed(init, saved, draft) {
      // Like an empty new folder name in the Explorer: closing an unsaved "New API" removes it.
      if (init.isNew && !saved && pendingApis.delete(init.key)) return provider.refresh();
      // Webview tabs cannot ask before closing; keep the unsaved form and offer it back —
      // only while the API still exists.
      if (!init.isNew && draft && specEntries().some((e) => e.url === init.key)) {
        drafts.set(init.key, draft);
        const reopen = vscode.l10n.t("Reopen");
        void vscode.window
          .showInformationMessage(vscode.l10n.t("Unsaved changes to {0} were kept.", init.name), reopen)
          .then((pick) => {
            if (pick === reopen) void openSettings(init.key);
          });
      }
    },
  });

  function takeDraft(key: string): SettingsData | undefined {
    const d = drafts.get(key);
    drafts.delete(key);
    return d;
  }

  // A URL on the clipboard to prefill — not one with credentials in it (user:pass@host).
  async function clipboardUrl(): Promise<string> {
    const clip = ((await vscode.env.clipboard.readText()) || "").trim();
    if (!isHttpUrl(clip)) return "";
    const u = new URL(clip);
    if (u.username || u.password) return "";
    return specEntries().some((e) => sameUrl(e.url, clip)) ? "" : clip;
  }

  async function openSettings(key: string, focus?: SettingsInit["focus"], preset?: AuthKind): Promise<void> {
    if (pendingApis.has(key)) {
      return settings.show({
        key,
        isNew: true,
        name: "",
        url: await clipboardUrl(),
        auth: preset ?? "none",
        username: "",
        hasToken: false,
        hasPassword: false,
        legacyToken: false,
        sharedWith: [],
        focus,
      });
    }
    const entry = specEntries().find((e) => e.url === key);
    if (!entry) return;
    const saved = await credsOf(hostOf(entry.url));
    settings.show({
      key,
      isNew: false,
      name: entry.name,
      url: entry.url,
      auth: preset ?? (saved.token ? "bearer" : saved.basic ? "basic" : "none"),
      username: saved.basic?.username ?? "",
      hasToken: !!saved.token,
      hasPassword: !!saved.basic?.password,
      legacyToken: !!(await context.secrets.get(LEGACY_TOKEN_KEY)),
      sharedWith: otherApisOnHost(hostOf(entry.url), entry.url).map((e) => e.name),
      draft: takeDraft(key),
      focus,
    });
  }

  // Add API (like a new folder in the Explorer): a "New API" node appears and its settings tab opens.
  // Explorer → "Add to OpenAPI Explorer": register a local JSON spec file, named by its title.
  // The same file is not added twice (also when the stored URL spells it differently).
  async function addSpecFile(uri?: vscode.Uri): Promise<void> {
    if (!uri?.fsPath) return;
    const url = pathToFileURL(uri.fsPath).href;
    const same = (u: string) => {
      try {
        return isFileUrl(u) && fileURLToPath(u) === uri.fsPath;
      } catch {
        return false;
      }
    };
    if (!specEntries().some((e) => same(e.url))) {
      let name = path.basename(uri.fsPath);
      try {
        name = (await ensureSpec(context, url, true)).spec.info?.title || name;
      } catch (e: any) {
        vscode.window.showWarningMessage(
          vscode.l10n.t(
            "Added, but the file could not be read as an OpenAPI document: {0}",
            e?.message ?? String(e)
          )
        );
      }
      await appendSpec({ name, url });
      forgetApis([url]);
    } else {
      vscode.window.showInformationMessage(vscode.l10n.t("{0} is already added.", path.basename(uri.fsPath)));
    }
    const node = (await provider.getChildren()).find((n) => n._apiRoot && n._specUrl && same(n._specUrl));
    if (node) await treeView.reveal(node, { select: true, focus: false, expand: true });
  }

  async function addApi(): Promise<void> {
    const key = `new:${++pendingSeq}`;
    pendingApis.set(key, pendingSeq);
    provider.refresh();
    await openSettings(key);
    const node = (await provider.getChildren()).find((n) => n._pendingKey === key);
    if (node) await treeView.reveal(node, { select: true, focus: false });
  }

  // API Settings / Remove / Copy URL target: the clicked node, or (keyboard) the selected one.
  const apiNodeOf = (arg?: Node): Node | undefined => {
    const n = arg ?? (treeView.selection[0] as Node | undefined);
    return (n?._apiRoot && n._specUrl) || n?._pendingKey ? n : undefined;
  };

  async function apiSettings(arg?: Node, focus?: SettingsInit["focus"], preset?: AuthKind): Promise<void> {
    const n = apiNodeOf(arg);
    if (n) return openSettings(n._pendingKey ?? n._specUrl!, focus, preset);
    // From the palette without a selection: pick the API.
    const url = await pickSpecUrl();
    if (url) await openSettings(url, focus, preset);
  }

  async function removeApi(arg?: Node): Promise<void> {
    const n = apiNodeOf(arg);
    if (!n) return;
    if (n._pendingKey) {
      settings.close(n._pendingKey, true);
      pendingApis.delete(n._pendingKey);
      return provider.refresh();
    }
    const remove = vscode.l10n.t("Remove API");
    const answer = await vscode.window.showWarningMessage(
      vscode.l10n.t("Remove {0}?", String(n.label)),
      { modal: true },
      remove
    );
    if (answer !== remove) return;
    settings.close(n._specUrl!, true);
    drafts.delete(n._specUrl!);
    await updateEntry(n._specUrl!, () => null);
    // The host's credentials go too, unless another API still uses that host (as when an API moves host).
    const host = hostOf(n._specUrl!);
    if (!isFileUrl(n._specUrl!) && otherApisOnHost(host).length === 0) await writeCreds(host, {});
    forgetApis([n._specUrl!]);
    releaseWatchers();
  }

  return { openSettings, addSpecFile, addApi, apiNodeOf, apiSettings, removeApi };
}
