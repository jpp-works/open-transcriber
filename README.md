# Open Transcriber

A web app that sends an assistant to your online meetings, writes down what was said and turns it into a summary, decisions and tasks.

Started as a personal project and has since been developed for a consulting firm.

**[Try the demo](https://jpp-works.github.io/open-transcriber/)**: it opens without signing up, with sample data and a simulated assistant. It runs entirely in your browser: nothing you type leaves the page, and reloading starts over.

https://github.com/user-attachments/assets/e0a54c96-5ffc-4327-82af-90469428301d

> **How this project is kept.** [transcriber.works](https://transcriber.works) runs from this repository. Ideas and bugs are welcome in the [issues](https://github.com/jpp-works/open-transcriber/issues), but there is no promise of replies, deadlines or security updates. Read [Before real use](#before-real-use).

The interface comes in Portuguese and English. The sample meetings are in Portuguese.

## What it does

- **Assistant in the meeting:** paste a Microsoft Teams, Google Meet or Zoom link, or connect a Google or Microsoft calendar, and the assistant joins, records and transcribes.
- **Summary:** paragraphs, decisions with who said it and when, and tasks with an owner and a due date. People can edit it, and every version is kept.
- **"For me":** each person can ask for their own summary, with what they have to do and where they were mentioned. Only they see it.
- **Projects:** documents (PDF, Word or text) give the AI the context of each project, and each project can have its own Word minutes template.
- **History and tasks:** search by exact word in every transcript, and a board with everyone's tasks.
- **Sharing:** with colleagues or by email, by hand or with automatic rules. Exports to PDF, Word and Markdown.
- **Several companies** in the same installation, with separate data, and four roles: user, project manager, administrator and developer (who runs the platform).

A meeting, with the summary, the decisions and the tasks:

![A meeting: summary, decisions with speaker and minute, tasks and participants](components/landing/meeting-en.webp)

The week, with the meetings and the assistant at work:

![Weekly calendar with the meetings, the link to send the assistant and the active assistant recording](components/landing/agenda-en.webp)

## Install it on your computer

You need [Node.js 22](https://nodejs.org), [pnpm 9](https://pnpm.io/installation) and [Docker](https://www.docker.com/products/docker-desktop/), which runs the database. You do not need any paid account: without keys, the app uses a simulated assistant and a simulated AI, with made-up text.

1. Download the code and install the dependencies. Copy `.env.example` first: the installation needs it.

   ```bash
   git clone https://github.com/jpp-works/open-transcriber.git
   cd open-transcriber
   cp .env.example .env
   pnpm install
   ```

2. Open `.env` and fill in these three lines. The other empty ones are optional.

   - `SEED_PASSWORD`: a password you choose for the sample people. At least 12 characters.
   - `SEED_TEMP_PASSWORD`: another one, different, for the sample people who have not signed in yet.
   - `BETTER_AUTH_SECRET`: a random secret, generated with this command:

   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
   ```

3. Start the database, create the tables and the sample data, and run the app:

   ```bash
   pnpm db:up
   pnpm exec prisma migrate deploy
   pnpm db:seed
   pnpm dev
   ```

4. Open http://localhost:3001/en and sign in with `rui.almeida@empresa-exemplo.test` (administrator) and the `SEED_PASSWORD` you chose. The app asks for a verification code: in development no email goes out, and the code is in the last line of `.outbox/emails.jsonl`. After signing in, the app opens in Portuguese, the language of the sample people; you can switch to English in the profile menu.

To see only the demo, open http://localhost:3001/en/demo.

## What it costs with real meetings

The code is free, but real meetings use paid services. Prices seen in December 2026; check them before you decide:

| Service                                    | What for                                      | Price                                                |
| ------------------------------------------ | --------------------------------------------- | ---------------------------------------------------- |
| [Recall.ai](https://www.recall.ai/pricing) | Joins the meeting, records and transcribes    | $0.50 per hour recorded + $0.15 per hour transcribed |
| [Anthropic](https://claude.com/pricing)    | Writes the summaries                          | By use, depending on the model                       |
| [Resend](https://resend.com/pricing)       | Sends the emails, including the sign-in codes | By number of emails                                  |
| Hosting                                    | App, PostgreSQL and file storage              | Depends on the host                                  |

## Tests

```bash
pnpm lint
pnpm typecheck
pnpm exec playwright install chromium   # once, installs the test browser
pnpm test:all                           # every test; Docker must be running
```

The tests use fictitious data and the simulated services. GitHub runs them on every change.

## Before real use

If you want to run the app with real people and real meetings, do your own security review first. Some points to know:

- **Consent:** recording people has legal rules. The assistant writes a message in the meeting chat when it joins, but informing people and having a legal basis is up to whoever uses it.
- **Where the data goes:** Recall.ai is used in its EU region, and the app deletes the recording there once the transcript is stored. The transcripts and project documents go to Anthropic, which does not guarantee processing only in the EU. Resend receives the emails. Google or Microsoft are used if someone connects a calendar, and Sentry receives errors if you turn it on. To check for leaked passwords, only the start of a hash goes to Have I Been Pwned.
- **Account lockout:** five wrong passwords lock an account for 15 minutes. Anyone who knows someone's email can repeat this and keep that person from signing in.
- **IP address:** the attempt limits trust the `X-Real-IP` header. Your proxy must replace whatever the visitor sends, or the limits can be bypassed.
- **One instance:** the demo limits are kept in memory, so they assume a single running copy of the app.
- **Page scripts:** the Content-Security-Policy only reports, it does not block yet.
- **Sample data:** the sample people and their emails are public. Never run `pnpm db:seed` in a real installation.

The [hosting guide](docs/HOSTING.md) explains what is needed, the backups and how to restore them. To report a security problem, see [SECURITY.md](SECURITY.md).

## How it is built

Next.js, TypeScript, PostgreSQL with Prisma, Better Auth, Tailwind CSS and shadcn/ui.

| Folder               | What it has                                                                |
| -------------------- | -------------------------------------------------------------------------- |
| `app`                | Pages and API routes. The addresses in Portuguese are in `i18n/routing.ts` |
| `components`         | Interface                                                                  |
| `server`             | Rules, permissions, database access and the connections to other services  |
| `messages`           | Every text of the interface, in Portuguese and English                     |
| `prisma`             | Database schema, migrations and sample data                                |
| `backups`, `scripts` | Encrypted backups and daily jobs                                           |
| `tests`              | End-to-end tests; the others are next to the code they test                |

It was developed with the help of Claude, by Anthropic.

## Feedback

Have you tried it or copied it? Would you have done something differently? [Open an issue](https://github.com/jpp-works/open-transcriber/issues): this project is also a way of learning, and other people's experience helps. Portuguese and English are both fine. Issues are public, so please leave out passwords, real meetings and real people's data.

## Licence

[MIT](LICENSE): you can use, copy, change and sell it, as long as you keep the copyright notice. The code comes without any warranty. The parts by other authors are in the [third-party notices](THIRD-PARTY-NOTICES.md).
