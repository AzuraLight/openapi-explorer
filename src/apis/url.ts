// No vscode import: the spec loader uses these and is unit tested without it.
import * as path from "node:path";
import { fileURLToPath } from "node:url";

export function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

export function originOf(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

// URLs compare equal regardless of a trailing slash.
export const sameUrl = (a: string, b: string): boolean => a.replace(/\/+$/, "") === b.replace(/\/+$/, "");

export const isHttpUrl = (s: string): boolean => {
  try {
    return /^https?:$/.test(new URL(s).protocol);
  } catch {
    return false;
  }
};

export const isFileUrl = (u: string): boolean => /^file:/i.test(u.trim());

// A file:// URL naming a file ("file:///dir/openapi.json"), not "file:" or "file:x" or a folder.
export const isFileSpecUrl = (s: string): boolean => {
  if (!/^file:\/\//i.test(s.trim())) return false;
  try {
    return !fileURLToPath(s.trim()).endsWith(path.sep);
  } catch {
    return false;
  }
};
