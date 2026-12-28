# Hosting

The site runs on Railway, in the EU region. These notes work for any host with Node and PostgreSQL.

## What is needed

| Part                         | What                                                                                                                                                                              |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| App                          | `pnpm build` and `pnpm start`. Before each release, `pnpm exec prisma migrate deploy`. Health check at `/api/health`.                                                             |
| PostgreSQL                   | Version 18 in production; development uses 17.                                                                                                                                    |
| Private S3-compatible bucket | Logos, project documents and minutes templates (`S3_*`).                                                                                                                          |
| Daily job                    | `pnpm jobs:purge`, once a day (the site uses 03:00 UTC): deletes the closed companies whose date has come and the expired demo copies, and checks that the night's backup exists. |
| Backup job                   | `backups/Dockerfile`, once a day before the daily job (the site uses 02:00 UTC), with a second private bucket (`BACKUP_S3_*`).                                                    |
| Resend                       | Sends the emails. **Without it the verification codes do not arrive and nobody can sign in.**                                                                                     |
| Recall.ai and Anthropic      | Record, transcribe and summarise.                                                                                                                                                 |
| Sentry                       | Optional: errors only.                                                                                                                                                            |

The variables are explained in `.env.example`. The app, the daily job and the backup job need the same `DATABASE_URL`; the jobs also need `RESEND_API_KEY`, `EMAIL_FROM` and `DEVELOPER_EMAIL` to send notices when something fails, and the daily job needs `RECALL_API_KEY` and both buckets.

## Before opening the app to real people

- **Do not run the seed.** The sample people and their emails are public.
- Generate a new `BETTER_AUTH_SECRET` and keep the secrets only on the host.
- Create the developer account: set `DEVELOPER_EMAIL` and run `pnpm developer:create`, which shows a temporary password only once. That account creates the companies.
- **IP address:** the app reads it from `X-Real-IP`. Confirm that your proxy replaces the value sent by the visitor.
- **Recall.ai:** use an account in the EU region (`eu-central-1`). In its dashboard, register the webhook endpoint `https://<your address>/api/webhooks/recall` for the bot and calendar events, and put the secret in `RECALL_WEBHOOK_SECRET`.
- **Calendars:** they need your own OAuth clients at Google and Microsoft. The redirect addresses are in `.env.example`.
- **The `/demo` page is always open:** any visitor, without signing in, creates a temporary sample company in the same database. The data is separate and there are limits, but there is no option to turn it off.
- **Landing page:** the texts in `messages/` describe this product. Change the name and the texts if you publish your own.
- Deal with GDPR: consent to record, privacy policy, retention periods and agreements with the services used.

## Backups

Backups are encrypted with [age](https://github.com/FiloSottile/age). The server only has the public key, so whoever gets into the server cannot open them. **Losing the private key means losing the backups.**

1. On your own computer, create the keys: `age-keygen -o private-key.txt`. Keep that file in a safe place, away from the server and the repository.
2. Put the public key (it starts with `age1`) in `backups/public-key.txt`, **replacing the one that is there**, which belongs to transcriber.works: with it, only its owner could open your backups. This one can go into the repository. Do it before building the image, which carries the file inside.
3. Run the backup job once and see that the files appear in the `backups/` folder of the bucket (or the one in `BACKUP_FOLDER`). Backups are kept for 30 days.
4. Download the file in the `proof/` folder and open it with your private key: `age -d -i private-key.txt <file>`. If you can read the phrase, your key opens the backups.

**Confirm that the backups exist.** Outside Railway, if the `BACKUP_S3_*` variables are missing, the daily job writes "No backups bucket: nothing to check" and ends without an error. Look at the bucket yourself after the first days.

## Restoring a backup

Always restore into a **new, empty database**; the commands refuse any other. You need `pg_restore` 18 and `age`, or the image in `backups/Dockerfile`.

1. Set `RESTORE_TARGET_URL` (the new database), `RESTORE_IDENTITY_FILE` (the private key file) and the `BACKUP_S3_*` variables (and `BACKUP_FOLDER`, if you use it). Without `RESTORE_KEY`, the most recent backup is used.
2. Run `pnpm backup:restore`. It restores and compares the tables, indexes, keys and migrations with the original.
3. Run `pnpm backup:prepare`. It ends every session and lists the companies and people to review, including companies that were deleted after the backup.
4. Point the app to the new database and check `/api/health`.

Test a restore before you need one.
