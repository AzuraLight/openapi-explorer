import * as vscode from "vscode";
import * as path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { appendSpec, specEntries } from "../apis/registry";
import { isFileUrl } from "../apis/url";
import { ensureSpec } from "../spec/specStore";
import { revealApi, type Node, type SwaggerTreeProvider } from "../tree/apiTree";

// Explorer → "Add to OpenAPI Explorer": register a local JSON spec file, named by its title.
// The same file is not added twice (also when the stored URL spells it differently).
export async function addSpecFile(
  deps: {
    context: vscode.ExtensionContext;
    provider: SwaggerTreeProvider;
    treeView: vscode.TreeView<Node>;
    forgetApis: (urls: string[]) => void;
  },
  uri?: vscode.Uri
): Promise<void> {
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
      name = (await ensureSpec(deps.context, url, true)).spec.info?.title || name;
    } catch (e: any) {
      vscode.window.showWarningMessage(
        vscode.l10n.t(
          "Added, but the file could not be read as an OpenAPI document: {0}",
          e?.message ?? String(e)
        )
      );
    }
    await appendSpec({ name, url });
    deps.forgetApis([url]);
  } else {
    vscode.window.showInformationMessage(vscode.l10n.t("{0} is already added.", path.basename(uri.fsPath)));
  }
  await revealApi(deps.provider, deps.treeView, same);
}
