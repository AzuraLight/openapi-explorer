// Credentials per host (SecretStorage) and the request headers built from them.
import * as vscode from "vscode";
import { apisOnHost, specEntries } from "../apis/registry";
import { hostOf, isFileUrl } from "../apis/url";

// Credentials are stored per host (like npm/git/gh) so a credential is only ever sent to its own host.
const SECRET_TOKEN_KEY = "swaggerViewer.bearerTokens"; // { [host]: token }
const SECRET_BASIC_KEY = "swaggerViewer.basicAuth"; // { [host]: { username, password } }
// ≤1.1.0 stored a single global token here; migrated by migrateLegacyToken().
export const LEGACY_TOKEN_KEY = "swaggerViewer.authToken";

interface BasicCredential {
  username: string;
  password: string;
}

// The credentials of one host.
export interface Credentials {
  token?: string;
  basic?: BasicCredential;
}

// Configured headers + SecretStorage credentials → request headers.
// Priority: custom Authorization header > Bearer token > Basic (username/password).
// Token and Basic credentials are per-host; targetUrl selects which host's credential applies.
// `override` uses the given credentials instead of the stored ones (settings tab test / save).
export async function buildHeaders(
  context: vscode.ExtensionContext,
  targetUrl: string,
  override?: Credentials
): Promise<Record<string, string>> {
  const cfg = vscode.workspace.getConfiguration("swaggerViewer");
  const headers: Record<string, string> = { ...(cfg.get<Record<string, string>>("headers") || {}) };
  // Header names are case-insensitive: "authorization" in the settings is a custom Authorization header too.
  const custom = Object.entries(headers).some(([k, v]) => /^authorization$/i.test(k) && v);
  if (!custom) {
    const { token, basic } = override ?? (await readCredentials(context, hostOf(targetUrl)));
    if (token) {
      headers["Authorization"] = `Bearer ${token}`;
    } else if (basic) {
      const encoded = Buffer.from(`${basic.username}:${basic.password}`).toString("base64");
      headers["Authorization"] = `Basic ${encoded}`;
    }
  }
  return headers;
}

// A { [host]: value } map stored as JSON in one SecretStorage entry. Invalid entries are dropped.
async function readHostMap<T>(
  context: vscode.ExtensionContext,
  key: string,
  isValid: (v: unknown) => v is T
): Promise<Record<string, T>> {
  const raw = await context.secrets.get(key);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      return Object.fromEntries(Object.entries(parsed).filter(([, v]) => isValid(v))) as Record<string, T>;
    }
  } catch {
    /* ignore corrupted value */
  }
  return {};
}

async function writeHostMap(context: vscode.ExtensionContext, key: string, map: object): Promise<void> {
  if (Object.keys(map).length === 0) await context.secrets.delete(key);
  else await context.secrets.store(key, JSON.stringify(map));
}

const isBasic = (v: unknown): v is BasicCredential =>
  !!v &&
  typeof (v as BasicCredential).username === "string" &&
  typeof (v as BasicCredential).password === "string";
const isToken = (v: unknown): v is string => typeof v === "string" && v.length > 0;

export const readBasicAuthMap = (c: vscode.ExtensionContext) => readHostMap(c, SECRET_BASIC_KEY, isBasic);
export const readTokenMap = (c: vscode.ExtensionContext) => readHostMap(c, SECRET_TOKEN_KEY, isToken);

export async function readCredentials(context: vscode.ExtensionContext, host: string): Promise<Credentials> {
  return { token: (await readTokenMap(context))[host], basic: (await readBasicAuthMap(context))[host] };
}

// Replaces the host's credentials: a missing one is deleted.
export async function writeCredentials(
  context: vscode.ExtensionContext,
  host: string,
  c: Credentials
): Promise<void> {
  const tokens = await readTokenMap(context);
  const basics = await readBasicAuthMap(context);
  if (c.token) tokens[host] = c.token;
  else delete tokens[host];
  if (c.basic) basics[host] = c.basic;
  else delete basics[host];
  await writeHostMap(context, SECRET_TOKEN_KEY, tokens);
  await writeHostMap(context, SECRET_BASIC_KEY, basics);
}

// After the API at `url` was removed or moved away: its host's credentials go too, unless another API
// still uses that host.
export async function dropUnusedCredentials(context: vscode.ExtensionContext, url: string): Promise<void> {
  const host = hostOf(url);
  if (!isFileUrl(url) && apisOnHost(host).length === 0) await writeCredentials(context, host, {});
}

// Hosts of registered remote APIs. A local file has no host: no credentials, no legacy-token move.
export function registeredHosts(): string[] {
  return [
    ...new Set(
      specEntries()
        .filter((c) => !isFileUrl(c.url))
        .map((c) => hostOf(c.url))
    ),
  ].filter(Boolean);
}

// ≤1.1.0 kept one global token and sent it to every host. Never spread it silently: with exactly one
// registered host it moves there; otherwise each API's settings tab offers "Use for this API", and until
// then it is kept but not sent anywhere.
export async function migrateLegacyToken(
  context: vscode.ExtensionContext,
  onChange: () => void,
  chooseHosts: () => Promise<void>
): Promise<void> {
  const legacy = await context.secrets.get(LEGACY_TOKEN_KEY);
  if (!legacy) return;
  const hosts = registeredHosts();
  if (hosts.length === 0) return;
  if (hosts.length === 1) {
    await assignLegacyToken(context, hosts);
    onChange();
    return;
  }
  const choose = vscode.l10n.t("Choose hosts");
  const answer = await vscode.window.showInformationMessage(
    vscode.l10n.t(
      "Auth tokens are now saved per host. Choose which host(s) your saved token belongs to — until then it is not sent."
    ),
    choose
  );
  if (answer === choose) await chooseHosts();
}

// override: the user chose this host explicitly ("Use for this API"), so replace a token already there.
export async function assignLegacyToken(
  context: vscode.ExtensionContext,
  hosts: string[],
  override = false
): Promise<boolean> {
  const legacy = await context.secrets.get(LEGACY_TOKEN_KEY);
  if (!legacy) return false;
  const map = await readTokenMap(context);
  for (const h of hosts) if (override || !map[h]) map[h] = legacy;
  await writeHostMap(context, SECRET_TOKEN_KEY, map);
  await context.secrets.delete(LEGACY_TOKEN_KEY);
  return true;
}
