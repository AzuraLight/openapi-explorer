import * as vscode from "vscode";
import { specEntries } from "../apis/registry";
import { hostOf } from "../apis/url";
import type { Node } from "./apiTree";

// Select the target spec (tree node argument / single / QuickPick)
export async function pickSpecUrl(arg?: Node): Promise<string | undefined> {
  if (arg?._specUrl) return arg._specUrl;
  const configs = specEntries();
  if (configs.length === 0) {
    vscode.window.showWarningMessage(vscode.l10n.t("No Swagger spec registered."));
    return undefined;
  }
  if (configs.length === 1) return configs[0].url;
  const pick = await vscode.window.showQuickPick(
    configs.map((c) => ({ label: c.name, description: hostOf(c.url), url: c.url })),
    { placeHolder: vscode.l10n.t("Select a spec (gateway)") }
  );
  return pick?.url;
}
