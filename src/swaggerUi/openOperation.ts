// Loading a spec and showing it in the Swagger UI panel.
import * as vscode from "vscode";
import { buildHttpOptions } from "../network/httpOptions";
import type { ResolveResult } from "../spec/specLoader";
import { ensureSpec, loadSpecOrReport } from "../spec/specStore";
import type { Node } from "../tree/apiTree";
import type { OpenApiSpec, Operation } from "../types";
import { openSwaggerUi, shownSpecUrl, type FocusTarget } from "./swaggerUi";

function showSpec(context: vscode.ExtensionContext, res: ResolveResult, focus?: FocusTarget): void {
  const httpOptions = () => buildHttpOptions(context, res.specUrl);
  openSwaggerUi(context, res.spec, res.spec.info?.title || "Swagger UI", res.specUrl, httpOptions, focus);
}

export async function openSpec(
  context: vscode.ExtensionContext,
  url: string,
  stillWanted: () => boolean = () => true
): Promise<void> {
  try {
    const res = await ensureSpec(context, url);
    if (stillWanted()) showSpec(context, res);
  } catch (e: any) {
    vscode.window.showErrorMessage(vscode.l10n.t("Failed to open Swagger UI: {0}", e?.message ?? String(e)));
  }
}

// After these APIs changed: redraw the panel if it shows one of them (and still does once it is loaded).
export async function redrawShown(context: vscode.ExtensionContext, urls: string[]): Promise<void> {
  const shown = shownSpecUrl();
  if (urls.includes(shown)) await openSpec(context, shown, () => shownSpecUrl() === shown);
}

export async function openOperation(context: vscode.ExtensionContext, node: Node): Promise<void> {
  if (!node?._specUrl) return;
  const res = await loadSpecOrReport(context, node._specUrl);
  if (!res) return;
  const focus: FocusTarget | undefined =
    node._kind === "model" && node._name
      ? { kind: "model", name: node._name }
      : node._kind === "endpoint" && node._tag && node._path && node._method
        ? {
            kind: "operation",
            tag: swaggerUiTag(res.spec, node._path, node._method),
            operationId: node._operationId,
            method: node._method,
            path: node._path,
          }
        : undefined;
  showSpec(context, res, focus);
}

// The section Swagger UI lists an operation under: its first tag, or "default" without tags
// (the tree shows those under "Other").
function swaggerUiTag(spec: OpenApiSpec, path: string, method: string): string {
  const op = spec.paths?.[path]?.[method.toLowerCase()] as Operation | undefined;
  return op?.tags?.[0] || "default";
}
