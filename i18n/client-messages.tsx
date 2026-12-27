import { NextIntlClientProvider } from "next-intl";
import { getMessages } from "next-intl/server";
import { pickMessages } from "./pick-messages";

// Translations for the browser components of an area. A provider inside another replaces the
// translations (it does not merge them), so each area lists everything its components use.

/** Used on every page (notices and language switcher). */
export const COMMON_CLIENT_MESSAGES = ["App", "Toasts", "LocaleSwitcher"] as const;

/** Notices after returning from Microsoft or Google (only in the root, where the toasts are). */
export const FLASH_CLIENT_MESSAGES = [
  "Shell.calendar.toasts",
  "Management.assistant.invite.connectedToast",
  "Management.assistant.invite.connectFailed",
] as const;

/** Top bar, bell, profile menu and the panels it opens. */
export const SHELL_CLIENT_MESSAGES = [
  ...COMMON_CLIENT_MESSAGES,
  "Shell",
  "Auth.newPassword",
  "Auth.errors",
  "Demo",
  "Tutorial",
] as const;

export async function ClientMessages({
  namespaces,
  children,
}: {
  namespaces: readonly string[];
  children: React.ReactNode;
}) {
  const messages = pickMessages(await getMessages(), namespaces);
  return <NextIntlClientProvider messages={messages}>{children}</NextIntlClientProvider>;
}
