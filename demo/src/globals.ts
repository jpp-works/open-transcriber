import { Buffer } from "buffer/";
import { setDemoClock } from "./clock";
import process from "./node/process";

// First module to run: prepares the browser before any app code.

const scope = globalThis as unknown as Record<string, unknown>;
scope.Buffer = Buffer;
scope.process = process;
scope.global = globalThis;
// The validation library (zod) tries to create code from text, which the site's security rules
// forbid; this way it does not even try.
scope.__zod_globalConfig = { jitless: true };
// Browsers only have this class on sites with special headers, which GitHub Pages does not send.
// The database library asks "is it one of these?" for every raw query (the History search) and fails
// if the name does not exist; with an empty class the answer is simply "no".
scope.SharedArrayBuffer ??= class SharedArrayBuffer {};

setDemoClock();

// Nothing stays in the browser after the visit: cookies and sessionStorage in memory only.
const jar = new Map<string, string>();
Object.defineProperty(document, "cookie", {
  configurable: true,
  get: () => [...jar].map(([name, value]) => `${name}=${value}`).join("; "),
  set(text: string) {
    const [pair = "", ...attributes] = text.split("; ");
    const at = pair.indexOf("=");
    const name = pair.slice(0, at);
    if (attributes.includes("max-age=0")) jar.delete(name);
    else jar.set(name, pair.slice(at + 1));
  },
});

const memory = new Map<string, string>();
Object.defineProperty(window, "sessionStorage", {
  configurable: true,
  value: {
    getItem: (key: string) => memory.get(key) ?? null,
    setItem: (key: string, value: string) => void memory.set(key, String(value)),
    removeItem: (key: string) => void memory.delete(key),
    clear: () => memory.clear(),
  },
});
