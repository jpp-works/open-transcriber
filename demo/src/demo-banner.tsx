"use client";

import { LocaleSwitcher } from "@/components/common/locale-switcher";
import { setLocaleAction } from "@/server/actions/profile";

// The banner is the app's own; its exit button starts over (messages.ts, server/demo-actions.ts).
export { DemoBanner } from "@/components/shell/demo-banner";

/** In place of "Entrar" (there is no sign-in here): the language, also used by the exports. */
export function DemoSignIn() {
  return <LocaleSwitcher size="sm" className="ml-2" save={setLocaleAction} />;
}
