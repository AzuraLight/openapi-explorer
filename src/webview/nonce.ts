import { randomBytes } from "node:crypto";

// For the Content-Security-Policy of a webview page: only scripts carrying it run.
export function makeNonce(): string {
  return randomBytes(16)
    .toString("base64")
    .replace(/[^A-Za-z0-9]/g, "");
}
