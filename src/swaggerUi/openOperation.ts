// ---------------- Swagger UI jump ----------------
import * as vscode from "vscode";
import { buildHttpOptions } from "../network/httpOptions";
import type { ResolveResult } from "../spec/specLoader";
import { ensureSpec } from "../spec/specStore";
import type { Node } from "../tree/apiTree";
import type { OpenApiSpec, Operation } from "../types";
import { openSwaggerUi, type FocusTarget } from "./swaggerUi";

export async function openOperation(context: vscode.ExtensionContext, node: Node): Promise<void> {
  if (!node?._specUrl) return;
  let res: ResolveResult;
  try {
    res = await ensureSpec(context, node._specUrl);
  } catch (e: any) {
    vscode.window.showErrorMessage(vscode.l10n.t("Failed to load spec: {0}", e?.message ?? String(e)));
    return;
  }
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
  const httpOptions = await buildHttpOptions(context, res.specUrl);
  openSwaggerUi(context, res.spec, res.spec.info?.title || "Swagger UI", res.specUrl, httpOptions, focus);
}

// The section Swagger UI lists an operation under: its first tag, or "default" without tags
// (the tree shows those under "Other").
function swaggerUiTag(spec: OpenApiSpec, path: string, method: string): string {
  const op = spec.paths?.[path]?.[method.toLowerCase()] as Operation | undefined;
  return op?.tags?.[0] || "default";
}
