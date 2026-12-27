// Notices from the backups and the daily job, to the developer account's email. Does not use
// sendEmail: that one queries the database, which may be exactly what failed, and without a Resend
// key it stores the email in a file without an error. Here, if the notice cannot go out, it fails.
// The text never carries the original error (it may contain the database URL): that stays in the
// logs.

const TITLE = "transcriber: backups";

export async function sendAlert(
  subject: string,
  text: string,
  env: NodeJS.ProcessEnv = process.env,
) {
  await sendDeveloperAlert(TITLE, subject, text, env);
}

/** The same notice with another title (e.g. the daily job's companies still to be deleted). */
export async function sendDeveloperAlert(
  title: string,
  subject: string,
  text: string,
  env: NodeJS.ProcessEnv = process.env,
) {
  const { RESEND_API_KEY, EMAIL_FROM, DEVELOPER_EMAIL } = env;
  if (!RESEND_API_KEY || !EMAIL_FROM || !DEVELOPER_EMAIL) {
    throw new Error("Notice not sent: RESEND_API_KEY, EMAIL_FROM or DEVELOPER_EMAIL is missing.");
  }
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: EMAIL_FROM,
      to: DEVELOPER_EMAIL,
      subject: `${title}: ${subject}`,
      text,
    }),
  });
  if (!response.ok) throw new Error(`Resend rejected the notice (${response.status}).`);
}
