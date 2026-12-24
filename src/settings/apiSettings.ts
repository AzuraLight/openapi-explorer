// Opening the "API settings" tab, and the API menu items (add, settings, remove).
import * as vscode from "vscode";
import { apisOnHost, specEntries, updateEntry } from "../apis/registry";
import { hostOf, isHttpUrl, sameUrl } from "../apis/url";
import {
  assignLegacyToken,
  dropUnusedCredentials,
  LEGACY_TOKEN_KEY,
  migrateLegacyToken,
  readCredentials,
  registeredHosts,
} from "../auth/credentials";
import { revealApi, type Node, type SwaggerTreeProvider } from "../tree/apiTree";
import { pickSpecUrl } from "../tree/pickSpecUrl";
import { ApiSettingsPanels, type AuthKind, type SettingsData, type SettingsInit } from "./apiSettingsPanel";
import { saveApi, testConnection } from "./saveApi";

interface ApiSettingsDeps {
  context: vscode.ExtensionContext;
  provider: SwaggerTreeProvider;
  treeView: vscode.TreeView<Node>;
  resetCaches: () => void;
  forgetApis: (urls: string[]) => void;
  releaseWatchers: () => void;
}

export function createApiSettings(deps: ApiSettingsDeps) {
  const { context, provider, treeView, resetCaches, forgetApis, releaseWatchers } = deps;
  const pendingApis = new Set<string>(); // "new:<n>", APIs being added (not saved yet)
  const drafts = new Map<string, SettingsData>(); // unsaved forms of closed settings tabs, by API URL
  let pendingSeq = 0;
  provider.pending = () => [...pendingApis];

  const settings = new ApiSettingsPanels({
    test: (init, data, post) => testConnection(context, init, data, post),

    async save(init, data, anyway, post, signal) {
      const onAdded = () => pendingApis.delete(init.key);
      if (!(await saveApi({ context, onAdded, forgetApis }, init, data, anyway, post, signal))) return false;
      drafts.delete(init.key);
      // The first API was just added: a legacy token now has exactly one host to move to.
      if (registeredHosts().length === 1) void migrateLegacyToken(context, resetCaches, async () => {});
      await revealApi(provider, treeView, (url) => url === data.url);
      return true;
    },

    async useLegacy(init, post) {
      const host = hostOf(init.url);
      if (!(await assignLegacyToken(context, [host], true))) return undefined;
      forgetApis(apisOnHost(host).map((e) => e.url));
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
    const host = hostOf(entry.url);
    const saved = await readCredentials(context, host);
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
      sharedWith: apisOnHost(host)
        .filter((e) => !sameUrl(e.url, entry.url))
        .map((e) => e.name),
      draft: takeDraft(key),
      focus,
    });
  }

  // Add API (like a new folder in the Explorer): a "New API" node appears and its settings tab opens.
  async function addApi(): Promise<void> {
    const key = `new:${++pendingSeq}`;
    pendingApis.add(key);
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
    const url = n._specUrl!;
    const remove = vscode.l10n.t("Remove API");
    const answer = await vscode.window.showWarningMessage(
      vscode.l10n.t("Remove {0}?", String(n.label)),
      { modal: true },
      remove
    );
    if (answer !== remove) return;
    settings.close(url, true);
    drafts.delete(url);
    await updateEntry(url, () => null);
    await dropUnusedCredentials(context, url);
    forgetApis([url]);
    releaseWatchers();
  }

  return { openSettings, addApi, apiNodeOf, apiSettings, removeApi };
}

// A URL on the clipboard to prefill — not one with credentials in it (user:pass@host).
async function clipboardUrl(): Promise<string> {
  const clip = ((await vscode.env.clipboard.readText()) || "").trim();
  if (!isHttpUrl(clip)) return "";
  const u = new URL(clip);
  if (u.username || u.password) return "";
  return specEntries().some((e) => sameUrl(e.url, clip)) ? "" : clip;
}
