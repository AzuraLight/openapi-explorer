// Translated error messages for the modules that do not import vscode (network, spec loader), so they can
// be unit tested without it. activate() passes in vscode.l10n.t; until then messages stay English.
type Translate = (message: string, ...args: (string | number)[]) => string;

let translate: Translate = (message, ...args) => message.replace(/\{(\d+)\}/g, (_, i) => String(args[i]));

export function setTranslate(f: Translate): void {
  translate = f;
}

export const t: Translate = (message, ...args) => translate(message, ...args);
