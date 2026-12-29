# Demo without a server

The whole app running in the visitor's browser: the same screens, the same actions and the same rules, with a PostgreSQL inside the page (PGlite). There is no server, database or sign-in; what is typed stays in the page and disappears on reloading or closing.

It lives in the `demo` branch, apart from `main`: the hosted app is published from `main`, and nothing here changes it.

## What differs from the app

- It opens straight on the Calendar of the sample company's administrator. "Ver como" (view as) switches person.
- Instead of "Entrar" (sign in) there is the language and "Recomeçar" (start over), which returns to the sample data.
- The day is always 3 December 2026, at 10:00, because the calendars are generated when the site is built.
- The assistant, the transcripts and the summaries are the simulated ones of the app's own demo: no meeting is joined and no text is sent to an AI service.
- The sample meetings are in Portuguese, also with the app in English.
- Emails and account creation stay turned off, as in the app's own demo.

## Commands

```bash
pnpm demo:build    # sample database (demo/generated) and site (demo/dist)
pnpm demo:preview  # opens the built site at http://localhost:4600
pnpm test:demo     # demo tests in Chromium, on a computer and on a phone (builds first)
```

With `DEMO_BROWSERS=all`, the main journey also runs in Firefox and WebKit, and the phone tests in WebKit (this is what CI does).

## How it works

- `demo/snapshot.ts` runs at build time: it applies the app's migrations to an empty database, creates the sample company with the same code as the app's demo, and stores it compressed. The page only opens it.
- `demo/vite.config.ts` swaps, through aliases, the modules that talked to the server (database, session, calendars, Next) for those in `demo/src`. Everything else is the app's own files.
- `demo/src/router.tsx` plays the part of Next: it picks the screen for the address, reads the data and waits for the writes in progress.
- The PDF, Word and Markdown files are made in the page, by the app's own code (`demo/src/export.ts`).
- The Content-Security-Policy is in the page. It only allows files to be requested from the site itself and does not need `'unsafe-eval'`.

## Publishing

`.github/workflows/demo.yml` tests each pull request into `demo` and, on each push to it, tests and publishes at https://jpp-works.github.io/open-transcriber/.

To bring in the changes made to the app since then, open a pull request from `main` into `demo`. Never the other way round.

Repository settings it needs: in Pages, the source "GitHub Actions"; in the `github-pages` environment, `demo` as the only branch allowed to publish (GitHub allows only the default branch at first).

- GitHub Pages serves the site in a folder with the repository's name. `DEMO_BASE` gives that folder to the build (`/open-transcriber/`); without it, the site is for the root of a domain.
- An address without a file of its own (`/open-transcriber/pt/historico`) opens `404.html`, a copy of the page, which shows the right screen.
- GitHub Pages does not let a site choose its headers. The Content-Security-Policy works from the page; `X-Frame-Options`, `X-Content-Type-Options` and `Permissions-Policy` are not sent, so another site can show the demo inside its own page. It has no sign-in and no real data.
