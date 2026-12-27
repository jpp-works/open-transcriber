import type { Metadata } from "next";
import Image from "next/image";
import { getLocale, getTranslations } from "next-intl/server";
import { ArrowRight, AtSign, Check, Globe, History, ShieldCheck } from "lucide-react";
import { LocaleSwitcher } from "@/components/common/locale-switcher";
import { AppLogo } from "@/components/common/app-logo";
import { DemoRequestForm } from "@/components/landing/demo-request-form";
import agendaEn from "@/components/landing/agenda-en.webp";
import agendaPt from "@/components/landing/agenda-pt.webp";
import meetingEn from "@/components/landing/meeting-en.webp";
import meetingPt from "@/components/landing/meeting-pt.webp";
import heroBg1600 from "@/components/landing/hero-bg-1600.webp";
import heroBg3200 from "@/components/landing/hero-bg-3200.webp";
import { buttonVariants } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { ClientMessages, COMMON_CLIENT_MESSAGES } from "@/i18n/client-messages";
import type { AppLocale } from "@/i18n/routing";
import { cn } from "@/lib/utils";

// Landing page: anyone without a session sees what the app does and can request a demo. Signed-in
// people never get here: proxy.ts sends them to their own screen. It is the only page that also
// serves phones (one column, full-width buttons). All animations stop with "reduce motion"
// (motion-safe:).

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Landing");
  return {
    // Full URLs (languages, sharing) built from the app's public address.
    metadataBase: new URL(process.env.BETTER_AUTH_URL || "http://localhost:3001"),
    title: { absolute: t("metaTitle") },
    description: t("metaDescription"),
    alternates: { languages: { pt: "/pt", en: "/en" } },
    openGraph: { title: t("metaTitle"), description: t("metaDescription"), type: "website" },
  };
}

type T = Awaited<ReturnType<typeof getTranslations<"Landing">>>;

const WIDE = "mx-auto max-w-[1160px] px-5 sm:px-6";
const PILL = "rounded-full";

/** Pill label, in the colour of the feature's panel. */
function Tag({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <p
      className={cn(
        "inline-flex rounded-full px-3 py-1 text-xs font-semibold tracking-[0.12em] uppercase",
        className,
      )}
    >
      {children}
    </p>
  );
}

/** White card floating above the hero screenshot (moves up and down 8 px). */
function FloatCard({
  className,
  delay,
  children,
}: {
  className: string;
  delay: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        "absolute z-20 hidden w-[230px] rounded-xl border bg-card p-3.5 shadow-float sm:block motion-safe:animate-float",
        className,
      )}
      style={{ animationDelay: delay }}
    >
      {children}
    </div>
  );
}

/** Meeting screenshot in a window frame, over a blue block, with 3 floating cards. */
function HeroShot({ t, en }: { t: T; en: boolean }) {
  return (
    <div className="relative mx-auto w-full max-w-[620px] py-6 sm:px-8 sm:py-12 lg:px-0">
      {/* Blue block rotated +3° behind the window (rotated -1.5°): visible at the corners. */}
      <div className="relative">
        <div
          aria-hidden
          className="absolute inset-0 translate-x-3 translate-y-3 rotate-3 rounded-[22px] bg-primary"
        />
        <div className="relative -rotate-[1.5deg] overflow-hidden rounded-xl border bg-card shadow-landing">
          <div aria-hidden className="flex gap-1.5 border-b px-3.5 py-2.5">
            <span className="size-2.5 rounded-full bg-destructive" />
            <span className="size-2.5 rounded-full bg-warning" />
            <span className="size-2.5 rounded-full bg-success" />
          </div>
          <Image
            src={en ? meetingEn : meetingPt}
            alt={t("hero.shotAlt")}
            priority
            sizes="(max-width: 1024px) 100vw, 620px"
            className="block h-auto w-full"
          />
        </div>
      </div>

      {/* On phones the cards are hidden (they would cover the screenshot), and the description
          with them. */}
      <div role="img" aria-label={t("hero.cardsLabel")} className="hidden sm:block">
        <FloatCard delay="0s" className="top-0 -left-2 lg:-left-10">
          <div className="flex items-center gap-3">
            <span aria-hidden className="flex h-6 items-end gap-[3px]">
              {[0, 0.25, 0.5, 0.15, 0.4].map((d) => (
                <span
                  key={d}
                  className="h-full w-[3px] origin-bottom rounded-full bg-primary motion-safe:animate-sound"
                  style={{ animationDelay: `${d}s` }}
                />
              ))}
            </span>
            <div>
              <div className="text-[13px] font-semibold">{t("hero.live")}</div>
              <div className="font-mono text-xs text-muted-foreground">00:12:45</div>
            </div>
          </div>
        </FloatCard>
        <FloatCard delay="-2s" className="bottom-2 -left-2 lg:-left-12">
          <div className="text-[11px] font-semibold tracking-[0.08em] text-success">
            {t("hero.taskLabel")}
          </div>
          <div className="mt-1 text-sm leading-snug font-semibold">{t("hero.task")}</div>
          <div className="mt-1 text-xs text-muted-foreground">{t("hero.taskMeta")}</div>
        </FloatCard>
        <FloatCard delay="-4s" className="-right-2 bottom-12 lg:-right-8">
          <div className="text-[11px] font-semibold tracking-[0.08em] text-primary">
            {t("hero.decisionLabel")}
          </div>
          <div className="mt-1 text-sm leading-snug font-semibold">{t("hero.decision")}</div>
          <div className="mt-1 text-xs text-muted-foreground">
            Sofia Rocha · <span className="font-mono">00:09:12</span>
          </div>
        </FloatCard>
      </div>
    </div>
  );
}

function StepCard({
  n,
  title,
  text,
  children,
}: {
  n: string;
  title: string;
  text: string;
  children: React.ReactNode;
}) {
  return (
    <li className="flex flex-col rounded-[18px] border border-white/14 bg-white/6 p-6">
      <span className="flex size-9 items-center justify-center rounded-md bg-card font-mono text-sm font-medium text-primary">
        {n}
      </span>
      <h3 className="mt-4 mb-2 text-xl font-semibold text-primary-foreground">{title}</h3>
      <p className="leading-normal text-landing-on-primary-text">{text}</p>
      <div aria-hidden className="mt-auto pt-6 text-xs">
        {children}
      </div>
    </li>
  );
}

function FeatureText({
  tag,
  tagClass,
  title,
  text,
}: {
  tag: string;
  tagClass: string;
  title: string;
  text: string;
}) {
  return (
    <div className="min-w-0">
      <Tag className={tagClass}>{tag}</Tag>
      <h3 className="mt-4 mb-4 text-[28px] leading-[1.12] font-bold tracking-[-0.02em] sm:text-[38px]">
        {title}
      </h3>
      <p className="max-w-[460px] text-[17px] leading-relaxed text-muted-foreground">{text}</p>
    </div>
  );
}

function TaskBoard({ t }: { t: T }) {
  const card = "rounded-md bg-card p-3 shadow-float";
  return (
    <div className="rounded-[28px] bg-landing-green-soft p-5 sm:p-10">
      <div
        role="img"
        aria-label={t("features.tasks.boardLabel")}
        className="grid grid-cols-1 gap-4 text-[13px] sm:grid-cols-3"
      >
        <div className="flex flex-col gap-3">
          <div className="font-semibold">{t("features.tasks.todo")}</div>
          <div className={cn(card, "sm:-rotate-2")}>
            {t("features.tasks.card1")}
            <div className="mt-1 text-xs text-destructive">{t("features.tasks.card1Due")}</div>
          </div>
          <div className={card}>{t("features.tasks.card2")}</div>
        </div>
        <div className="flex flex-col gap-3">
          <div className="font-semibold">{t("features.tasks.doing")}</div>
          <div className={card}>{t("features.tasks.card3")}</div>
        </div>
        <div className="flex flex-col gap-3">
          <div className="font-semibold">{t("features.tasks.done")}</div>
          <div className={cn(card, "text-muted-foreground")}>
            <Check aria-hidden className="mr-1 inline size-3.5 text-success" strokeWidth={1.5} />
            {t("features.tasks.card4")}
          </div>
        </div>
      </div>
    </div>
  );
}

function ForMeCard({ t }: { t: T }) {
  return (
    <div className="rounded-[28px] bg-landing-amber-soft p-5 sm:p-10">
      <div
        role="img"
        aria-label={t("features.forMe.cardLabel")}
        className="mx-auto max-w-[460px] rounded-xl bg-card p-5 shadow-float sm:p-6"
      >
        <div className="text-[13px] font-semibold text-warning">
          {t("features.forMe.cardTitle")}
        </div>
        <ul className="mt-4 flex flex-col gap-3 text-[15px] leading-snug">
          <li className="flex gap-2.5">
            <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-success" strokeWidth={1.5} />
            {t("features.forMe.task")}
          </li>
          <li className="flex gap-2.5">
            <AtSign aria-hidden className="mt-0.5 size-4 shrink-0 text-primary" strokeWidth={1.5} />
            {t("features.forMe.mentions")}
          </li>
        </ul>
      </div>
    </div>
  );
}

/** Faded white wave lines in the corner of the demo request block. */
function CornerWaves() {
  return (
    <svg
      aria-hidden
      viewBox="0 0 400 240"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      className="pointer-events-none absolute -top-6 -right-10 w-[420px] text-white/18"
    >
      {[0, 14, 28, 42, 56, 70, 84].map((dy) => (
        <path
          key={dy}
          d={`M0 ${70 + dy} C 70 ${10 + dy}, 130 ${130 + dy}, 200 ${70 + dy} S 330 ${10 + dy}, 400 ${70 + dy}`}
        />
      ))}
    </svg>
  );
}

export default async function LandingPage() {
  const locale = (await getLocale()) as AppLocale;
  const t = await getTranslations("Landing");
  const tApp = await getTranslations("App");
  const en = locale === "en";
  const big = "h-14 px-7 text-base w-full sm:w-auto";
  const navLink = "text-muted-foreground transition-colors hover:text-foreground";
  const mark = "box-decoration-clone px-0.5";
  const trust = [
    { key: "data", Icon: ShieldCheck },
    { key: "versions", Icon: History },
    { key: "languages", Icon: Globe },
  ] as const;

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="border-b bg-card">
        <div className={cn(WIDE, "flex items-center justify-between gap-4 py-3.5")}>
          <AppLogo name={tApp("name")} />
          <nav aria-label={t("nav.label")} className="hidden gap-7 text-sm lg:flex">
            <a href="#como-funciona" className={navLink}>
              {t("nav.how")}
            </a>
            <a href="#funcionalidades" className={navLink}>
              {t("nav.features")}
            </a>
            <a href="#seguranca" className={navLink}>
              {t("nav.security")}
            </a>
          </nav>
          <div className="flex items-center gap-2 sm:gap-3">
            <ClientMessages namespaces={COMMON_CLIENT_MESSAGES}>
              <LocaleSwitcher size="sm" />
            </ClientMessages>
            <Link
              href="/sign-in"
              className="px-2 text-sm font-medium text-foreground transition-colors hover:text-primary"
            >
              {t("signIn")}
            </Link>
            <a
              href="#pedir-demonstracao"
              className={cn(buttonVariants(), PILL, "hidden h-9 px-4 sm:inline-flex")}
            >
              {t("requestDemo")}
            </a>
          </div>
        </div>
      </header>

      <main>
        <div className="relative isolate overflow-hidden">
          {/* Decorative background: the lines of a conversation settling into a list. It sits at
              the bottom, behind everything, fades at the edges and is ignored by screen readers.
              Two sizes: 1600 and 3200 px. */}
          {/* eslint-disable-next-line @next/next/no-img-element -- two sizes already optimised by hand (webp) */}
          <img
            src={heroBg1600.src}
            srcSet={`${heroBg1600.src} 1600w, ${heroBg3200.src} 3200w`}
            sizes="100vw"
            alt=""
            aria-hidden
            decoding="async"
            className="pointer-events-none absolute inset-x-0 bottom-0 -z-10 h-auto w-full min-w-[900px] translate-y-[22%] opacity-35 select-none [mask-image:linear-gradient(to_right,transparent,black_12%,black_88%,transparent)] max-sm:left-1/2 max-sm:-translate-x-1/2"
          />
          <div
            className={cn(
              WIDE,
              "grid items-center gap-10 pt-12 pb-20 sm:pt-16 sm:pb-28 lg:grid-cols-[1.05fr_1fr] lg:gap-14",
            )}
          >
            <section className="min-w-0">
              <p className="inline-flex flex-wrap items-center gap-2.5 rounded-full border bg-card py-1.5 pr-4 pl-1.5 text-[13px] text-muted-foreground">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-landing-rec-soft px-2.5 py-1 font-semibold text-recording">
                  <span
                    aria-hidden
                    className="size-2 rounded-full bg-recording motion-safe:animate-rec"
                  />
                  {t("recording")}
                </span>
                {t("platforms")}
              </p>
              <h1 className="mt-6 text-[40px] leading-[1.06] font-extrabold tracking-[-0.035em] sm:text-[56px] lg:text-[64px] lg:leading-[1.02]">
                {t.rich("title", {
                  decided: (chunks) => (
                    <span
                      className={cn(
                        mark,
                        "bg-[linear-gradient(transparent_60%,var(--color-landing-mark-blue)_60%)]",
                      )}
                    >
                      {chunks}
                    </span>
                  ),
                  assigned: (chunks) => (
                    <span
                      className={cn(
                        mark,
                        "bg-[linear-gradient(transparent_60%,var(--color-landing-mark-green)_60%)]",
                      )}
                    >
                      {chunks}
                    </span>
                  ),
                })}
              </h1>
              <p className="mt-6 max-w-[540px] text-lg leading-relaxed text-muted-foreground sm:text-xl">
                {t("lead")}
              </p>
              <div className="mt-8 flex flex-col gap-3 sm:flex-row">
                <a
                  href="#pedir-demonstracao"
                  className={cn(buttonVariants(), PILL, big, "font-semibold shadow-float")}
                >
                  {t("requestDemo")}
                </a>
                <Link
                  href="/demo"
                  prefetch={false}
                  rel="nofollow"
                  className={cn(buttonVariants({ variant: "outline" }), PILL, big, "bg-card")}
                >
                  {t("tryNow")}
                  <ArrowRight aria-hidden className="size-4" strokeWidth={1.5} />
                </Link>
              </div>
              <p className="mt-3 text-xs text-muted-foreground">{t("tryNote")}</p>
            </section>
            <HeroShot t={t} en={en} />
          </div>
        </div>

        <section
          id="como-funciona"
          aria-labelledby="como-funciona-titulo"
          className="scroll-mt-4 bg-primary text-primary-foreground"
        >
          <div className={cn(WIDE, "py-16 sm:py-24")}>
            <p className="text-xs font-semibold tracking-[0.14em] text-landing-on-primary uppercase">
              {t("howLabel")}
            </p>
            <h2
              id="como-funciona-titulo"
              className="mt-3 mb-10 text-[30px] leading-[1.1] font-bold tracking-[-0.02em] sm:mb-12 sm:text-[44px]"
            >
              {t.rich("howTitle", {
                soft: (chunks) => <span className="text-landing-on-primary">{chunks}</span>,
              })}
            </h2>
            <ol className="grid grid-cols-1 gap-5 md:grid-cols-3">
              <StepCard n="1" title={t("steps.send.title")} text={t("steps.send.text")}>
                <div className="flex gap-2 rounded-md bg-card p-2 text-foreground">
                  <span className="flex-1 truncate rounded-md border border-input p-1.5 text-muted-foreground">
                    {t("steps.send.link")}
                  </span>
                  <span className="rounded-full bg-primary px-3 py-1.5 text-primary-foreground">
                    {t("steps.send.button")}
                  </span>
                </div>
              </StepCard>
              <StepCard n="2" title={t("steps.receive.title")} text={t("steps.receive.text")}>
                <div className="rounded-md bg-card p-2.5 text-foreground">
                  <span className="font-semibold text-success">✓ {t("steps.receive.ready")}</span> ·{" "}
                  {t("steps.receive.meeting")}
                </div>
              </StepCard>
              <StepCard n="3" title={t("steps.share.title")} text={t("steps.share.text")}>
                <div className="flex flex-wrap gap-1.5">
                  {(["pdf", "word", "markdown", "email"] as const).map((chip) => (
                    <span
                      key={chip}
                      className="rounded-full border border-white/20 px-3 py-1.5 text-primary-foreground"
                    >
                      {t(`steps.share.chips.${chip}`)}
                    </span>
                  ))}
                </div>
              </StepCard>
            </ol>
          </div>
        </section>

        <section
          id="funcionalidades"
          aria-labelledby="funcionalidades-titulo"
          className={cn(WIDE, "flex scroll-mt-4 flex-col gap-20 py-20 sm:gap-28 sm:py-28")}
        >
          <h2 id="funcionalidades-titulo" className="sr-only">
            {t("nav.features")}
          </h2>
          <div className="grid items-center gap-10 lg:grid-cols-[0.9fr_1.1fr] lg:gap-16">
            <FeatureText
              tag={t("features.agenda.label")}
              tagClass="bg-landing-blue-soft text-primary"
              title={t("features.agenda.title")}
              text={t("features.agenda.text")}
            />
            {/* The screenshot runs off the right side of the panel (cut by the edge). */}
            <div className="overflow-hidden rounded-[28px] bg-landing-blue-soft pt-6 pl-6 sm:pt-10 sm:pl-10">
              <div className="w-[125%] overflow-hidden rounded-tl-xl border-t border-l shadow-float">
                <Image
                  src={en ? agendaEn : agendaPt}
                  alt={t("features.agenda.alt")}
                  sizes="(max-width: 1024px) 125vw, 760px"
                  className="block h-auto w-full"
                />
              </div>
            </div>
          </div>
          <div className="grid items-center gap-10 lg:grid-cols-[1.1fr_0.9fr] lg:gap-16">
            <div className="lg:order-first">
              <TaskBoard t={t} />
            </div>
            <div className="order-first lg:order-last">
              <FeatureText
                tag={t("features.tasks.label")}
                tagClass="bg-landing-green-soft text-success-strong"
                title={t("features.tasks.title")}
                text={t("features.tasks.text")}
              />
            </div>
          </div>
          <div className="grid items-center gap-10 lg:grid-cols-[0.9fr_1.1fr] lg:gap-16">
            <FeatureText
              tag={t("features.forMe.label")}
              tagClass="bg-landing-amber-soft text-warning"
              title={t("features.forMe.title")}
              text={t("features.forMe.text")}
            />
            <ForMeCard t={t} />
          </div>
        </section>

        <section
          id="seguranca"
          aria-labelledby="seguranca-titulo"
          className={cn(WIDE, "scroll-mt-4 pb-20 sm:pb-28")}
        >
          <h2 id="seguranca-titulo" className="sr-only">
            {t("trust.label")}
          </h2>
          <ul className="grid grid-cols-1 gap-10 rounded-[28px] border bg-card p-8 sm:p-12 md:grid-cols-3">
            {trust.map(({ key, Icon }) => (
              <li key={key}>
                <span className="flex size-11 items-center justify-center rounded-xl bg-status-tint text-primary">
                  <Icon aria-hidden className="size-5" strokeWidth={1.5} />
                </span>
                <h3 className="mt-5 mb-2 text-lg font-semibold">{t(`trust.${key}.title`)}</h3>
                <p className="leading-normal text-muted-foreground">{t(`trust.${key}.text`)}</p>
              </li>
            ))}
          </ul>
        </section>

        <section
          id="pedir-demonstracao"
          aria-labelledby="pedir-demonstracao-titulo"
          className={cn(WIDE, "scroll-mt-4 pb-20 sm:pb-28")}
        >
          <div className="relative isolate grid items-center gap-10 overflow-hidden rounded-[32px] bg-primary p-6 sm:p-12 lg:grid-cols-2 lg:gap-14 lg:p-16">
            <CornerWaves />
            <div className="relative min-w-0">
              <h2
                id="pedir-demonstracao-titulo"
                className="text-[30px] leading-[1.1] font-bold tracking-[-0.02em] text-primary-foreground sm:text-[44px]"
              >
                {t("demoTitle")}
              </h2>
              <p className="mt-4 text-[17px] leading-normal text-landing-on-primary-text">
                {t("demoReply")}
              </p>
            </div>
            <div className="relative min-w-0 rounded-[20px] bg-card p-5 text-foreground sm:p-7 [&_button[type=submit]]:rounded-full">
              <ClientMessages namespaces={[...COMMON_CLIENT_MESSAGES, "Landing.form"]}>
                <DemoRequestForm />
              </ClientMessages>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t bg-card p-6 text-center text-[13px] text-muted-foreground">
        {t("footer")}
      </footer>
    </div>
  );
}
