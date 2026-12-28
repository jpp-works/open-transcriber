import { MESSAGES as APP } from "@/i18n/messages";
import { TEXTS } from "./texts";

// The app's texts. Only the exit button of the demo banner changes: there is no sign-in to go to, so
// it starts over.
const withRestart = (locale: keyof typeof APP) => {
  const texts = APP[locale];
  const banner = { ...texts.Demo.banner, exit: TEXTS[locale].restart };
  return { ...texts, Demo: { ...texts.Demo, banner } };
};

export const MESSAGES: typeof APP = { pt: withRestart("pt"), en: withRestart("en") };
