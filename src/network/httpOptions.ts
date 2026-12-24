// Connection settings (proxy / CA / strictSSL) and credentials → options for the network layer.
import * as vscode from "vscode";
import { buildHeaders, type BasicCredential } from "../auth/credentials";
import type { HttpOptions } from "./http";

export async function buildHttpOptions(
  context: vscode.ExtensionContext,
  targetUrl?: string,
  override?: { token?: string; basic?: BasicCredential }
): Promise<HttpOptions> {
  const cfg = vscode.workspace.getConfiguration("swaggerViewer");
  const vscodeProxy = vscode.workspace.getConfiguration("http").get<string>("proxy") || "";
  return {
    headers: await buildHeaders(context, targetUrl, override),
    strictSSL: cfg.get<boolean>("strictSSL", true),
    caCertPath: cfg.get<string>("caCertPath") || undefined,
    proxy: cfg.get<string>("proxy") || vscodeProxy || undefined,
  };
}
