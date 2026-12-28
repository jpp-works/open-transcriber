// In the app, each area sends the browser only its own texts. Here they are all in the page already
// (main.tsx), so there is nothing to pick.
export const COMMON_CLIENT_MESSAGES = [] as const;
export const SHELL_CLIENT_MESSAGES = [] as const;

export function ClientMessages({
  children,
}: {
  namespaces: readonly string[];
  children: React.ReactNode;
}) {
  return children;
}
