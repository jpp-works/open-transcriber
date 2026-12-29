import { tmpdir } from "node:os";
import { join } from "node:path";

/** Outbox for the test app's emails (end to end), separate from the development one. */
export const E2E_OUTBOX = join(tmpdir(), "transcriber-e2e-outbox.jsonl");

/**
 * Domains of the example company's copies, one per test file: the files run in parallel and each
 * new sign-in cancels the same person's previous code, so none shares accounts with another.
 */
export const E2E_DOMAINS = {
  /** Sign-in screens: measurements and texts (screens.spec.ts). */
  screens: "ecras.example.test",
  /** Top bar, profile menu, bell and notices (shell.spec.ts). */
  shell: "barra.example.test",
  /** Skeletons, navigation bar and motion (loading.spec.ts). */
  loading: "carregamento.example.test",
  /** Admin › Users and Projects (management.spec.ts). */
  management: "gestao.example.test",
  /** Calendar: send and remove the assistant (agenda.spec.ts). */
  agenda: "agenda.example.test",
  /** Meeting: summary, transcript and tasks (meeting.spec.ts). */
  meeting: "reuniao.example.test",
  /** Calendars, grid and Admin › Assistant and integrations (calendar.spec.ts). */
  calendar: "calendario.example.test",
  /** History and Task board (history-tasks.spec.ts). */
  history: "historico.example.test",
  /** Project context: documents and brief (project-context.spec.ts). */
  projectContext: "contexto.example.test",
  /** Minutes template: upload and export (minutes-template.spec.ts). */
  minutesTemplate: "ata.example.test",
  /** Content-Security-Policy: going through the app without violations (csp.spec.ts). */
  csp: "csp.example.test",
  /** The app on a phone (mobile.spec.ts). */
  mobile: "telemovel.example.test",
} as const;

/** Where the demo requests go in the test app (DEMO_REQUEST_TO). */
export const DEMO_REQUEST_TO = "pedidos-demo@e2e.example.test";

/** Guided tour not seen yet: opens by itself on first access (tutorial.spec.ts). */
export const TUTORIAL_DOMAIN = "visita.example.test";

/** Developer used only by the companies panel tests (developer.spec.ts). */
export const PANEL_DEVELOPER = "developer@painel-plataforma.test";

/** Everyone with a 10-character password, from before the 12-character rule (auth.spec.ts). */
export const SHORT_PASSWORD_DOMAIN = "password-curta.example.test";

/** Suspended company: nobody in it can sign in (auth.spec.ts). */
export const SUSPENDED_DOMAIN = "suspensa.example.test";
