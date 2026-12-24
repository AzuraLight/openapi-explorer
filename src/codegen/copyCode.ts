// ---------------- Code generation (tree right-click) ----------------
import * as vscode from "vscode";
import { endpointDetail } from "../spec/model";
import type { ResolveResult } from "../spec/specLoader";
import { ensureSpec } from "../spec/specStore";
import type { Node } from "../tree/apiTree";
import { genAxiosClient, genFetchClient } from "./genClient";
import { genCurl } from "./genCurl";
import { genTsForEndpoint, genTsForModel } from "./genTypes";

export async function copyForNode(
  context: vscode.ExtensionContext,
  node: Node,
  kind: "ts" | "fetch" | "axios" | "curl"
): Promise<void> {
  if (!node?._specUrl) return;
  let res: ResolveResult;
  try {
    res = await ensureSpec(context, node._specUrl);
  } catch (e: any) {
    vscode.window.showErrorMessage(vscode.l10n.t("Failed to load spec: {0}", e?.message ?? String(e)));
    return;
  }
  const spec = res.spec;
  let text = "";
  let label = "";

  try {
    if (node._kind === "model" && node._name) {
      text = genTsForModel(spec, node._name);
      label = "TypeScript";
    } else if (node._kind === "endpoint" && node._path && node._method) {
      const detail = endpointDetail(spec, node._path, node._method);
      if (!detail) return;
      if (kind === "ts") {
        text = genTsForEndpoint(spec, detail);
        label = "TypeScript";
      } else if (kind === "fetch") {
        text = genFetchClient(spec, detail, res.specUrl);
        label = "fetch";
      } else if (kind === "axios") {
        text = genAxiosClient(spec, detail, res.specUrl);
        label = "axios";
      } else {
        text = genCurl(spec, detail, res.specUrl);
        label = "cURL";
      }
    } else {
      return;
    }
  } catch (e: any) {
    vscode.window.showErrorMessage(vscode.l10n.t("Failed to generate code: {0}", e?.message ?? String(e)));
    return;
  }
  await vscode.env.clipboard.writeText(text);
  vscode.window.showInformationMessage(vscode.l10n.t("Copied {0} to clipboard.", label));
}
