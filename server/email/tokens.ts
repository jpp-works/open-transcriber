// Design tokens (light theme) for the emails. Email clients do not accept CSS variables, so the
// values live here, in a single place, equal to globals.css.
export const emailTokens = {
  background: "#F6F6F4",
  card: "#FFFFFF",
  foreground: "#14181F",
  mutedForeground: "#5C626E",
  muted: "#EFEFEB",
  border: "#DCDCD6",
  primary: "#182C54",
  primaryForeground: "#FFFFFF",
  radiusMd: "6px",
  radiusLg: "8px",
  fontSans: "Inter, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
  fontMono: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
} as const;
