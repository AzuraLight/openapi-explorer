// Runs and compiles generated code.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as ts from "typescript";

export interface Sent {
  method: string;
  url: string; // with the query
  headers: Record<string, string>;
  body: any;
}

// What a server answers: `body` as text.
interface Answer {
  status?: number;
  body?: string;
}

// Calls the function `name` of a generated fetch or axios client and returns what it sent and its result.
// The axios here does what axios 1.23.0 was measured to do with the arguments the clients use.
export async function callClient(
  code: string,
  name: string,
  args: unknown[],
  { status = 200, body = "{}" }: Answer = {}
): Promise<{ sent: Sent; result: any }> {
  const js = ts.transpileModule(code, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  let sent: Sent | undefined;
  const fetch = async (url: string, init: any) => {
    sent = { method: init.method, url, headers: init.headers ?? {}, body: init.body };
    return new Response(status === 204 ? null : body, { status });
  };
  const axiosCall = async (method: string, url: string, data: any, cfg: any = {}) => {
    const params = Object.entries(cfg.params ?? {}).filter(([, v]) => v !== undefined && v !== null);
    const query =
      cfg.params instanceof URLSearchParams ? cfg.params : new URLSearchParams(params as [string, string][]);
    const headers = { ...cfg.headers };
    const plain = !!data && Object.getPrototypeOf(data) === Object.prototype;
    if (plain && !headers["Content-Type"]) headers["Content-Type"] = "application/json";
    if (data instanceof URLSearchParams) headers["Content-Type"] = "application/x-www-form-urlencoded";
    const asIs = cfg.responseType || !/^[{["\d]/.test(body);
    sent = {
      method: method.toUpperCase(),
      url: cfg.params ? `${url}?${query}` : url,
      headers,
      body: plain || Array.isArray(data) ? JSON.stringify(data) : data,
    };
    if (cfg.responseType === "blob") return { status, data: new Blob([body]) };
    return { status, data: status === 204 ? "" : asIs ? body : JSON.parse(body) };
  };
  const axios: Record<string, unknown> = {};
  for (const m of ["post", "put", "patch"])
    axios[m] = (url: string, data: any, cfg: any) => axiosCall(m, url, data, cfg);
  for (const m of ["get", "delete", "head", "options"])
    axios[m] = (url: string, cfg: any) => axiosCall(m, url, cfg?.data, cfg);
  const exports: any = {};
  new Function("exports", "require", "fetch", js)(
    exports,
    () => ({ default: axios, __esModule: true }),
    fetch
  );
  const result = await exports[name](...args);
  return { sent: sent!, result };
}

// The arguments a shell passes to curl. The script goes in through stdin: as one argument of sh, a
// command with a large body is over Linux's limit (E2BIG).
export function curlArgs(command: string): string[] {
  const input = `curl() { printf '%s\\0' "$@"; }\n${command}\n`;
  return execFileSync("sh", [], { encoding: "utf8", input }).split("\0").slice(0, -1);
}

// What `tsc --noEmit --strict` says about these files, by name; "" when they compile.
export function compileErrors(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "oae-codegen-"));
  try {
    const all: Record<string, string> = {
      "axios.d.ts":
        'declare module "axios" { const axios: { [m: string]: <T>(...a: unknown[]) => Promise<{ data: T; status: number }> }; export default axios; }',
      ...files,
    };
    for (const [name, code] of Object.entries(all)) writeFileSync(join(dir, name), code);
    const options = "--noEmit --strict --target es2020 --lib es2020,dom --moduleResolution node".split(" ");
    const tsc = join(__dirname, "..", "..", "node_modules", "typescript", "bin", "tsc");
    execFileSync(process.execPath, [tsc, ...options, ...Object.keys(all).map((n) => join(dir, n))], {
      encoding: "utf8",
    });
    return "";
  } catch (e: any) {
    return String(e.stdout || e.message);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
