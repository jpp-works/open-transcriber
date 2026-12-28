import { Component, Suspense, useEffect, type ReactNode } from "react";
import { NextIntlClientProvider } from "next-intl";
import { LastScreenTracker } from "@/components/shell/last-screen";
import { NavigationProgress } from "@/components/shell/navigation-progress";
import { Toaster } from "@/components/shell/toaster";
import { TopBarSkeleton } from "@/components/shell/top-bar-skeleton";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { MESSAGES } from "@/i18n/messages";
import { routing, type AppLocale } from "@/i18n/routing";
import { intlLocale } from "@/lib/format/locale";
import { installExport, prepareOffline } from "./export";
import { withoutBase } from "./paths";
import { firstView, Router, type View } from "./router";
import { openDemo } from "./server/demo-actions";
import { TEXTS } from "./texts";

/** The language before there is a screen: the address one or, without it, the browser one. */
const startLocale = (): AppLocale => {
  const asked = withoutBase(window.location.pathname).split("/")[1] as AppLocale;
  if (routing.locales.includes(asked)) return asked;
  return navigator.language.toLowerCase().startsWith("en") ? "en" : "pt";
};

function Message({ title, text, children }: { title: string; text?: string; children: ReactNode }) {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-4 bg-background px-4 text-center">
      <h1 className="text-xl font-semibold">{title}</h1>
      {text && <p className="text-muted-foreground">{text}</p>}
      {children}
    </main>
  );
}

function Loading() {
  const text = TEXTS[startLocale()].loading;
  return (
    <div className="min-h-screen bg-background">
      <p role="status" className="border-b bg-status-tint px-8 py-3 text-sm">
        {text}
      </p>
      <TopBarSkeleton appName="transcriber" />
      <div className="flex w-full flex-col gap-6 px-8 py-8" aria-hidden>
        <Skeleton className="h-10 w-64 rounded-sm" />
        <Skeleton className="h-96 w-full rounded-lg" />
      </div>
    </div>
  );
}

class Failure extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    const { failed: opening, broken } = TEXTS[startLocale()];
    const failed = opened ? broken : opening;
    return (
      <Message title={failed.title} text={failed.description}>
        <Button onClick={() => window.location.reload()}>{failed.retry}</Button>
      </Message>
    );
  }
}

function Screen({ view }: { view: View }) {
  const { locale, tree } = view;
  useEffect(() => {
    document.documentElement.lang = intlLocale[locale];
  }, [locale]);
  return (
    <NextIntlClientProvider locale={locale} messages={MESSAGES[locale]} timeZone="Europe/Lisbon">
      <NavigationProgress />
      <LastScreenTracker />
      {tree}
      <Toaster />
    </NextIntlClientProvider>
  );
}

installExport();
/** It has already opened: an error from here on is midway, not on opening. */
let opened = false;
const first = openDemo()
  .then(firstView)
  .then((view) => {
    opened = true;
    return view;
  });
void first.then(prepareOffline, () => {});

export function App() {
  return (
    <Failure>
      <Suspense fallback={<Loading />}>
        <Router first={first}>{(view) => <Screen view={view} />}</Router>
      </Suspense>
    </Failure>
  );
}
