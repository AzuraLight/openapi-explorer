// Loading a spec and showing it in the Swagger UI panel.
import * as vscode from "vscode";
import { buildHttpOptions } from "../network/httpOptions";
import { operationOf } from "../spec/model";
import type { ResolveResult } from "../spec/specLoader";
import { ensureSpec, loadSpecOrReport } from "../spec/specStore";
import type { Node } from "../tree/apiTree";
import type { OpenApiSpec } from "../types";
import { openSwaggerUi, shownSpecUrl, type FocusTarget } from "./swaggerUi";

// The URL the shown spec was loaded with: the registered one, which may be a docs page, or a group's.
let shownApiUrl = "";

function showSpec(
  context: vscode.ExtensionContext,
  url: string,
  res: ResolveResult,
  focus?: FocusTarget
): void {
  shownApiUrl = url;
  const httpOptions = () => buildHttpOptions(context, res.specUrl);
  openSwaggerUi(context, res.spec, res.spec.info?.title || "Swagger UI", res.specUrl, httpOptions, focus);
}

export async function openSpec(
  context: vscode.ExtensionContext,
  url: string,
  onlyIfShown = false
): Promise<void> {
  try {
    const res = await ensureSpec(context, url);
    if (!onlyIfShown || (shownSpecUrl() && shownApiUrl === url)) showSpec(context, url, res);
  } catch (e: any) {
    vscode.window.showErrorMessage(vscode.l10n.t("Failed to open Swagger UI: {0}", e?.message ?? String(e)));
  }
}

// After these APIs (or all of them) changed: redraw the panel if it shows one of them (and still does
// once it is loaded).
export async function redrawShown(context: vscode.ExtensionContext, urls?: string[]): Promise<void> {
  if (shownSpecUrl() && (!urls || urls.includes(shownApiUrl))) await openSpec(context, shownApiUrl, true);
}

export async function openOperation(context: vscode.ExtensionContext, node: Node): Promise<void> {
  if (!node?._specUrl) return;
  const res = await loadSpecOrReport(context, node._specUrl);
  if (!res) return;
  const focus: FocusTarget | undefined =
    node._kind === "model" && node._name
      ? { kind: "model", name: node._name }
      : (node._kind === "endpoint" || node._kind === "webhook") && node._tag && node._path && node._method
        ? {
            kind: "operation",
            tag:
              node._kind === "webhook"
                ? "webhooks" // Swagger UI's fixed tag for its Webhooks section
                : swaggerUiTag(res.spec, node._tag, node._path, node._method),
            operationId: node._operationId,
            method: node._method,
            path: node._path,
          }
        : undefined;
  showSpec(context, node._specUrl, res, focus);
}

// The section Swagger UI lists an operation under: each of its tags, or "default" without tags
// (the tree shows those under "Other").
function swaggerUiTag(spec: OpenApiSpec, tag: string, path: string, method: string): string {
  return operationOf(spec, { path, method })?.tags?.includes(tag) ? tag : "default";
}
