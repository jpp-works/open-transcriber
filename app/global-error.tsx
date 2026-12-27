"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import * as Sentry from "@sentry/nextjs";
import { Button } from "@/components/ui/button";
import { intlLocale } from "@/lib/format/locale";
import en from "@/messages/en.json";
import pt from "@/messages/pt.json";
import "./globals.css";

// Replaces the root layout when it fails, so there is no next-intl here: the language comes from
// the first segment of the URL.
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  const locale = usePathname()?.startsWith("/en") ? "en" : "pt";
  const t = (locale === "en" ? en : pt).GlobalError;

  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);

  return (
    <html lang={intlLocale[locale]}>
      <body className="font-sans">
        <main className="flex min-h-screen flex-col items-center justify-center gap-4 p-8 text-center">
          <h1 className="text-lg font-semibold">{t.title}</h1>
          <p className="text-sm text-muted-foreground">{t.description}</p>
          <Button onClick={() => retry()}>{t.retry}</Button>
        </main>
      </body>
    </html>
  );
}
