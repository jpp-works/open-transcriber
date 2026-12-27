// Picks parts of the translations (whole namespaces or paths such as "Auth.errors"), so each area
// sends the browser only what its components use.

type Messages = Record<string, unknown>;

export function pickMessages(messages: Messages, paths: readonly string[]): Messages {
  const picked: Messages = {};
  for (const path of paths) {
    const keys = path.split(".");
    let source: unknown = messages;
    for (const key of keys) source = (source as Messages | undefined)?.[key];
    if (source === undefined) throw new Error(`Missing translations: ${path}`);
    let target = picked;
    keys.slice(0, -1).forEach((key) => {
      target = (target[key] ??= {}) as Messages;
    });
    target[keys.at(-1)!] = source;
  }
  return picked;
}
