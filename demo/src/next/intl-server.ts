import { createTranslator } from "next-intl";
import { MESSAGES } from "@/i18n/messages";
import { currentLocale } from "../router";

// next-intl/server in the browser: the texts of the address language.
export const getLocale = async () => currentLocale();
export const getMessages = async () => MESSAGES[currentLocale()];

export const getTranslations = async (namespace: string) => {
  const locale = currentLocale();
  return createTranslator({
    locale,
    messages: MESSAGES[locale],
    namespace: namespace as never,
    timeZone: "Europe/Lisbon",
  });
};
