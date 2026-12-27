import "server-only";
import { appendFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { prisma } from "@/server/data/db";

// Sending emails. With RESEND_API_KEY, sends through Resend; without a key (development, tests)
// nothing goes out: the email stays in the local outbox .outbox/emails.jsonl and appears in the
// console. The end-to-end tests read the codes from there. For people in a demo copy nothing ever
// goes out, even if the caller forgets.

export type OutgoingEmail = {
  to: string;
  subject: string;
  text: string;
  html?: string;
  /** To find the email in the tests (e.g. "verificationCode"). */
  kind: string;
  /** Where replies go (e.g. whoever shared the summary). */
  replyTo?: string;
  /** Attached files (e.g. the transcript as .txt). */
  attachments?: { filename: string; content: string; contentType: string }[];
};

/** Local outbox; the end-to-end tests use their own (EMAIL_OUTBOX_FILE). */
export const OUTBOX_FILE =
  process.env.EMAIL_OUTBOX_FILE ?? path.join(process.cwd(), ".outbox", "emails.jsonl");

/** The recipient is a person in a demo copy. */
async function isDemoRecipient(to: string): Promise<boolean> {
  const user = await prisma.user.findUnique({
    where: { email: to.toLowerCase() },
    select: { member: { select: { company: { select: { isDemo: true } } } } },
  });
  return user?.member?.company.isDemo ?? false;
}

export async function sendEmail(email: OutgoingEmail): Promise<void> {
  if (await isDemoRecipient(email.to)) {
    console.info(`[email] ${email.kind} not sent: demo.`);
    return;
  }
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    await mkdir(path.dirname(OUTBOX_FILE), { recursive: true });
    await appendFile(
      OUTBOX_FILE,
      JSON.stringify({ ...email, sentAt: new Date().toISOString() }) + "\n",
    );
    console.info(`[email] ${email.kind} → ${email.to}: ${email.subject}`);
    return;
  }

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: process.env.EMAIL_FROM,
      to: email.to,
      subject: email.subject,
      text: email.text,
      html: email.html,
      ...(email.replyTo && { reply_to: email.replyTo }),
      ...(email.attachments && {
        attachments: email.attachments.map((a) => ({
          filename: a.filename,
          content: Buffer.from(a.content).toString("base64"),
          content_type: a.contentType,
        })),
      }),
    }),
  });
  if (!response.ok) {
    throw new Error(`Resend rejected the email (${response.status}): ${await response.text()}`);
  }
}
