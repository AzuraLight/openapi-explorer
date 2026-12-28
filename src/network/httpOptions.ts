// Connection settings (proxy / CA / strictSSL) and credentials → options for the network layer.
import * as vscode from "vscode";
import { buildHeaders, type Credentials } from "../auth/credentials";
import type { HttpOptions } from "./http";

export async function buildHttpOptions(
  context: vscode.ExtensionContext,
  targetUrl: string,
  override?: Credentials
): Promise<HttpOptions> {
  const cfg = vscode.workspace.getConfiguration("swaggerViewer");
  const vscodeHttp = vscode.workspace.getConfiguration("http");
  const ownProxy = cfg.get<string>("proxy");
  const unpatched = !!ownProxy && vscodeHttp.get<string>("proxySupport") === "override";
  return {
    headers: await buildHeaders(context, targetUrl, override),
    strictSSL: cfg.get<boolean>("strictSSL", true),
    caCertPath: cfg.get<string>("caCertPath") || undefined,
    proxy: ownProxy || vscodeHttp.get<string>("proxy") || undefined,
    noProxy: vscodeHttp.get<string[]>("noProxy"),
    unpatched,
    systemCa: unpatched && vscodeHttp.get<boolean>("systemCertificates", true),
  };
}
