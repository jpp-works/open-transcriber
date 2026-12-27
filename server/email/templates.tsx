import { Link } from "@react-email/components";
import { render } from "@react-email/render";
import { createTranslator } from "next-intl";
import { routing, type AppLocale } from "@/i18n/routing";
import { DEFAULT_TIME_ZONE } from "@/lib/format/dates";
import { intlLocale } from "@/lib/format/locale";
import en from "@/messages/en.json";
import pt from "@/messages/pt.json";
import {
  CodeBlock,
  EmailLayout,
  ItemList,
  LinkFallback,
  Paragraph,
  PrimaryButton,
  SectionTitle,
} from "./layout";
import type { OutgoingEmail } from "./send";
import { emailTokens } from "./tokens";

// Emails in the recipient's language (messages/*.json, Emails section). The HTML and plain text
// versions come from the same sentences, so they never say different things.

const messages = { pt, en } as const;

export function toLocale(value: string | null | undefined): AppLocale {
  return routing.locales.includes(value as AppLocale)
    ? (value as AppLocale)
    : routing.defaultLocale;
}

function translator(locale: AppLocale) {
  return createTranslator({ locale, messages: messages[locale], namespace: "Emails" });
}

const plain = (...parts: string[]) => parts.filter(Boolean).join("\n\n");

export async function verificationCodeEmail(
  to: string,
  locale: AppLocale,
  code: string,
): Promise<OutgoingEmail> {
  const t = translator(locale);
  const k = "verificationCode" as const;
  const html = await render(
    <EmailLayout
      lang={intlLocale[locale]}
      preview={t(`${k}.preview`, { code })}
      heading={t(`${k}.heading`)}
      footer={t("footer")}
    >
      <Paragraph>{t(`${k}.intro`)}</Paragraph>
      <CodeBlock spaced>{code}</CodeBlock>
      <Paragraph>{t(`${k}.validity`)}</Paragraph>
      <Paragraph muted>{t(`${k}.ignore`)}</Paragraph>
    </EmailLayout>,
  );
  return {
    kind: "verificationCode",
    to,
    subject: t(`${k}.subject`, { code }),
    text: plain(t(`${k}.intro`), code, t(`${k}.validity`), t(`${k}.ignore`), t("footer")),
    html,
  };
}

export async function resetPasswordEmail(
  to: string,
  locale: AppLocale,
  url: string,
): Promise<OutgoingEmail> {
  const t = translator(locale);
  const k = "resetPassword" as const;
  const html = await render(
    <EmailLayout
      lang={intlLocale[locale]}
      preview={t(`${k}.preview`)}
      heading={t(`${k}.heading`)}
      footer={t("footer")}
    >
      <Paragraph>{t(`${k}.intro`)}</Paragraph>
      <PrimaryButton href={url}>{t(`${k}.button`)}</PrimaryButton>
      <Paragraph>{t(`${k}.validity`)}</Paragraph>
      <LinkFallback label={t("linkFallback")} href={url} />
      <Paragraph muted>{t(`${k}.ignore`)}</Paragraph>
    </EmailLayout>,
  );
  return {
    kind: "resetPassword",
    to,
    subject: t(`${k}.subject`),
    text: plain(t(`${k}.intro`), url, t(`${k}.validity`), t(`${k}.ignore`), t("footer")),
    html,
  };
}

/** Code to confirm suspending, reactivating or closing a company (developer panel). */
export async function actionCodeEmail(
  to: string,
  locale: AppLocale,
  code: string,
  { action, company }: { action: "suspend" | "reactivate" | "close"; company: string },
): Promise<OutgoingEmail> {
  const t = translator(locale);
  const k = "actionCode" as const;
  const values = { code, action, company };
  const html = await render(
    <EmailLayout
      lang={intlLocale[locale]}
      preview={t(`${k}.preview`, values)}
      heading={t(`${k}.heading`)}
      footer={t("footer")}
    >
      <Paragraph>{t(`${k}.intro`, values)}</Paragraph>
      <CodeBlock spaced>{code}</CodeBlock>
      <Paragraph>{t(`${k}.validity`)}</Paragraph>
      <Paragraph muted>{t(`${k}.ignore`)}</Paragraph>
    </EmailLayout>,
  );
  return {
    kind: "actionCode",
    to,
    subject: t(`${k}.subject`, values),
    text: plain(t(`${k}.intro`, values), code, t(`${k}.validity`), t(`${k}.ignore`), t("footer")),
    html,
  };
}

/** Invitation to the first admin of a new company (developer panel). */
export async function companyAdminEmail(
  to: string,
  locale: AppLocale,
  data: { company: string; temporaryPassword: string; signInUrl: string },
): Promise<OutgoingEmail> {
  const t = translator(locale);
  const k = "companyAdmin" as const;
  const html = await render(
    <EmailLayout
      lang={intlLocale[locale]}
      preview={t(`${k}.preview`)}
      heading={t(`${k}.heading`)}
      footer={t("footer")}
    >
      <Paragraph>{t(`${k}.intro`, { company: data.company })}</Paragraph>
      <Paragraph>{t(`${k}.credentials`, { email: to })}</Paragraph>
      <CodeBlock>{data.temporaryPassword}</CodeBlock>
      <PrimaryButton href={data.signInUrl}>{t(`${k}.button`)}</PrimaryButton>
      <Paragraph muted>{t(`${k}.next`)}</Paragraph>
      <LinkFallback label={t("linkFallback")} href={data.signInUrl} />
    </EmailLayout>,
  );
  return {
    kind: "companyAdmin",
    to,
    subject: t(`${k}.subject`, { company: data.company }),
    text: plain(
      t(`${k}.intro`, { company: data.company }),
      t(`${k}.credentials`, { email: to }),
      data.temporaryPassword,
      data.signInUrl,
      t(`${k}.next`),
      t("footer"),
    ),
    html,
  };
}

/** Invitation with a temporary password (Admin › Users). */
export async function invitationEmail(
  to: string,
  locale: AppLocale,
  data: { company: string; inviter: string; temporaryPassword: string; signInUrl: string },
): Promise<OutgoingEmail> {
  const t = translator(locale);
  const k = "invitation" as const;
  const html = await render(
    <EmailLayout
      lang={intlLocale[locale]}
      preview={t(`${k}.preview`)}
      heading={t(`${k}.heading`)}
      footer={t("footer")}
    >
      <Paragraph>{t(`${k}.intro`, { inviter: data.inviter, company: data.company })}</Paragraph>
      <Paragraph>{t(`${k}.credentials`, { email: to })}</Paragraph>
      <CodeBlock>{data.temporaryPassword}</CodeBlock>
      <PrimaryButton href={data.signInUrl}>{t(`${k}.button`)}</PrimaryButton>
      <Paragraph muted>{t(`${k}.next`)}</Paragraph>
      <LinkFallback label={t("linkFallback")} href={data.signInUrl} />
    </EmailLayout>,
  );
  return {
    kind: "invitation",
    to,
    subject: t(`${k}.subject`, { company: data.company }),
    text: plain(
      t(`${k}.intro`, { inviter: data.inviter, company: data.company }),
      t(`${k}.credentials`, { email: to }),
      data.temporaryPassword,
      data.signInUrl,
      t(`${k}.next`),
      t("footer"),
    ),
    html,
  };
}

/** Notice of new notifications, without details (can be turned off in the profile menu). */
export async function notificationsEmail(
  to: string,
  locale: AppLocale,
  data: { count: number; url: string },
): Promise<OutgoingEmail> {
  const t = translator(locale);
  const k = "notifications" as const;
  const html = await render(
    <EmailLayout
      lang={intlLocale[locale]}
      preview={t(`${k}.preview`, { count: data.count })}
      heading={t(`${k}.heading`)}
      footer={t("footer")}
    >
      <Paragraph>{t(`${k}.intro`, { count: data.count })}</Paragraph>
      <PrimaryButton href={data.url}>{t(`${k}.button`)}</PrimaryButton>
      <Paragraph muted>{t(`${k}.turnOff`)}</Paragraph>
      <LinkFallback label={t("linkFallback")} href={data.url} />
    </EmailLayout>,
  );
  return {
    kind: "notifications",
    to,
    subject: t(`${k}.subject`),
    text: plain(t(`${k}.intro`, { count: data.count }), data.url, t(`${k}.turnOff`), t("footer")),
    html,
  };
}

export type MeetingSummaryEmailData = {
  meeting: string;
  sharer: { name: string; email: string };
  /** Date and platform already formatted ("Mon, 9 Nov 2026", "Teams"). */
  date: string;
  platform: string;
  /** null: the part was not included. */
  paragraphs: string[] | null;
  decisions: { text: string; detail?: string }[] | null;
  tasks: { text: string; owner: string; mentioned: string | null; due: string | null }[] | null;
  /** Transcript as text (attachment), if included. */
  transcript: string | null;
  /** Where "transcriber" in the credit footer leads (always on). */
  creditUrl: string;
};

/** Meeting summary for an external person (Share › email). Replies go to whoever shared it. */
export async function meetingSummaryEmail(
  to: string,
  locale: AppLocale,
  data: MeetingSummaryEmailData,
): Promise<OutgoingEmail> {
  const t = translator(locale);
  const k = "meetingSummary" as const;
  const values = { name: data.sharer.name, meeting: data.meeting };
  const file = `${t(`${k}.transcriptFile`)}.txt`;
  const meta = t(`${k}.meta`, { date: data.date, platform: data.platform });
  const tasks = data.tasks?.map((task) => ({
    text: task.text,
    detail: t(`${k}.taskDetail`, {
      owner: task.mentioned
        ? `${task.owner} · ${t(`${k}.mentioned`, { name: task.mentioned })}`
        : task.owner,
      due: task.due ?? t(`${k}.noDue`),
    }),
  }));
  // Credit footer: "transcriber" is the link.
  const [creditBefore = "", creditAfter = ""] = t(`${k}.credit`, { brand: "\u0000" }).split(
    "\u0000",
  );
  const html = await render(
    <EmailLayout
      lang={intlLocale[locale]}
      preview={t(`${k}.preview`, values)}
      heading={data.meeting}
      footer={t(`${k}.reply`, values)}
      credit={
        <>
          {creditBefore}
          <Link
            href={data.creditUrl}
            style={{ color: emailTokens.mutedForeground, textDecoration: "underline" }}
          >
            transcriber
          </Link>
          {creditAfter}
        </>
      }
    >
      <Paragraph muted>{meta}</Paragraph>
      <Paragraph>{t(`${k}.intro`, values)}</Paragraph>
      {data.paragraphs && (
        <>
          <SectionTitle>{t(`${k}.summary`)}</SectionTitle>
          {data.paragraphs.map((p, i) => (
            <Paragraph key={i}>{p}</Paragraph>
          ))}
        </>
      )}
      {data.decisions && (
        <>
          <SectionTitle>{t(`${k}.decisions`)}</SectionTitle>
          {data.decisions.length ? (
            <ItemList numbered items={data.decisions} />
          ) : (
            <Paragraph muted>{t(`${k}.noDecisions`)}</Paragraph>
          )}
        </>
      )}
      {tasks && (
        <>
          <SectionTitle>{t(`${k}.tasks`)}</SectionTitle>
          {tasks.length ? (
            <ItemList items={tasks} />
          ) : (
            <Paragraph muted>{t(`${k}.noTasks`)}</Paragraph>
          )}
        </>
      )}
      {data.transcript !== null && <Paragraph muted>{t(`${k}.transcript`, { file })}</Paragraph>}
    </EmailLayout>,
  );
  const section = (title: string, lines: string[]) => [title, ...lines].join("\n");
  return {
    kind: "meetingSummary",
    to,
    replyTo: data.sharer.email,
    subject: t(`${k}.subject`, values),
    text: plain(
      data.meeting,
      meta,
      t(`${k}.intro`, values),
      data.paragraphs ? section(t(`${k}.summary`), data.paragraphs) : "",
      data.decisions
        ? section(
            t(`${k}.decisions`),
            data.decisions.length
              ? data.decisions.map(
                  (d, i) => `${i + 1}. ${d.text}${d.detail ? ` (${d.detail})` : ""}`,
                )
              : [t(`${k}.noDecisions`)],
          )
        : "",
      tasks
        ? section(
            t(`${k}.tasks`),
            tasks.length ? tasks.map((x) => `- ${x.text} (${x.detail})`) : [t(`${k}.noTasks`)],
          )
        : "",
      data.transcript !== null ? t(`${k}.transcript`, { file }) : "",
      t(`${k}.reply`, values),
      `${t(`${k}.credit`, { brand: "transcriber" })}: ${data.creditUrl}`,
    ),
    html,
    ...(data.transcript !== null && {
      attachments: [
        { filename: file, content: data.transcript, contentType: "text/plain; charset=utf-8" },
      ],
    }),
  };
}

/**
 * Demo request from the landing page, for the site's owner (always in Portuguese). Replying
 * answers the requester.
 */
export async function demoRequestEmail(
  to: string,
  data: { name: string; email: string; company: string; locale: AppLocale; at: Date },
): Promise<OutgoingEmail> {
  const locale: AppLocale = "pt";
  const t = translator(locale);
  const k = "demoRequest" as const;
  const when = new Intl.DateTimeFormat(intlLocale[locale], {
    dateStyle: "long",
    timeStyle: "short",
    timeZone: DEFAULT_TIME_ZONE,
  }).format(data.at);
  // The name and company are free text: ":" and "/" get spaces around them, so a URL typed there
  // does not arrive as a clickable link.
  const unlinked = (text: string) =>
    text
      .replace(/\s*([:/])\s*/g, " $1 ")
      .replace(/\s+/g, " ")
      .trim();
  const rows = [
    `${t(`${k}.name`)}: ${unlinked(data.name)}`,
    `${t(`${k}.email`)}: ${data.email}`,
    `${t(`${k}.company`)}: ${unlinked(data.company)}`,
    `${t(`${k}.when`)}: ${when}`,
    `${t(`${k}.language`)}: ${t(`${k}.languages.${data.locale}`)}`,
  ];
  const html = await render(
    <EmailLayout
      lang={intlLocale[locale]}
      preview={t(`${k}.preview`)}
      heading={t(`${k}.heading`)}
      footer={t("footer")}
    >
      <Paragraph>{t(`${k}.intro`)}</Paragraph>
      <ItemList items={rows.map((text) => ({ text }))} />
      <Paragraph muted>{t(`${k}.reply`)}</Paragraph>
    </EmailLayout>,
  );
  return {
    kind: "demoRequest",
    to,
    replyTo: data.email,
    subject: t(`${k}.subject`),
    text: plain(t(`${k}.intro`), rows.join("\n"), t(`${k}.reply`), t("footer")),
    html,
  };
}
