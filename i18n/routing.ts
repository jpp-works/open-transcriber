import { defineRouting } from "next-intl/routing";

export const routing = defineRouting({
  locales: ["pt", "en"],
  defaultLocale: "pt",
  localePrefix: "always",
  // URLs translated per language. The key is the folder in app/[locale].
  pathnames: {
    "/": "/",
    "/sign-in": { pt: "/entrar", en: "/sign-in" },
    "/code": { pt: "/codigo", en: "/code" },
    "/new-password": { pt: "/nova-password", en: "/new-password" },
    "/recover": { pt: "/recuperar", en: "/recover" },
    "/reset-password": { pt: "/repor-password", en: "/reset-password" },
    "/demo": "/demo",
    "/calendar": { pt: "/agenda", en: "/calendar" },
    "/history": { pt: "/historico", en: "/history" },
    "/tasks": { pt: "/tarefas", en: "/tasks" },
    "/management": { pt: "/gestao", en: "/management" },
    "/meetings/[id]": { pt: "/reunioes/[id]", en: "/meetings/[id]" },
    "/developer": "/developer",
  },
});

export type AppLocale = (typeof routing.locales)[number];
/** URLs without parameters: those used as plain text (redirects, navigation). */
export type AppPathname = Exclude<keyof typeof routing.pathnames, `${string}[${string}]${string}`>;
