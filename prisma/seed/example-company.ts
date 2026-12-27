// Fictitious data of the example company. The emails use the .test domain, which never exists on
// the internet.

export const EMAIL_DOMAIN = "empresa-exemplo.test";

export const COMPANY = {
  name: "Empresa Exemplo, Lda.",
  defaultLocale: "pt",
  timeZone: "Europe/Lisbon",
} as const;

export type PersonKey = "ra" | "ms" | "sr" | "jf" | "tm" | "ic" | "lp";

export type SeedPerson = {
  name: string;
  /** Part before the @. */
  email: string;
  jobTitle: string;
  access: "USER" | "PM" | "ADMIN";
  status: "ACTIVE" | "INVITED" | "INACTIVE";
};

export const PEOPLE: Record<PersonKey, SeedPerson> = {
  ra: {
    name: "Rui Almeida",
    email: "rui.almeida",
    jobTitle: "Diretor",
    access: "ADMIN",
    status: "ACTIVE",
  },
  ms: {
    name: "Marta Silva",
    email: "marta.silva",
    jobTitle: "Gestora de projeto",
    access: "PM",
    status: "ACTIVE",
  },
  sr: {
    name: "Sofia Rocha",
    email: "sofia.rocha",
    jobTitle: "Gestora de projeto",
    access: "PM",
    status: "ACTIVE",
  },
  jf: {
    name: "Joana Faria",
    email: "joana.faria",
    jobTitle: "Engenheira",
    access: "USER",
    status: "ACTIVE",
  },
  tm: {
    name: "Tiago Moreira",
    email: "tiago.moreira",
    jobTitle: "Engenheiro",
    access: "USER",
    status: "ACTIVE",
  },
  ic: {
    name: "Inês Carvalho",
    email: "ines.carvalho",
    jobTitle: "Comercial",
    access: "USER",
    status: "INVITED",
  },
  lp: {
    name: "Luís Pires",
    email: "luis.pires",
    jobTitle: "Engenheiro",
    access: "USER",
    status: "INACTIVE",
  },
};

export const PROJECTS: {
  code: string;
  name: string;
  client: string | null;
  pms: PersonKey[];
  members: PersonKey[];
}[] = [
  {
    code: "2026-014",
    name: "Projeto Aurora",
    client: "Cliente Norte",
    pms: ["ms"],
    members: ["ra", "jf", "tm"],
  },
  {
    code: "2026-021",
    name: "Portal de clientes",
    client: "Cliente Sul",
    pms: ["sr"],
    members: ["jf"],
  },
  // No PM and no client.
  { code: "2026-009", name: "Migração do ERP", client: null, pms: [], members: ["tm"] },
];

const HOUR = 60 * 60 * 1000;

/** The bell notifications, for Rui. The times count from the moment of the seed. */
export const NOTIFICATIONS: {
  recipient: PersonKey;
  type: "SUMMARY_READY" | "MEETING_SHARED" | "BOT_FAILED" | "SUMMARY_UPDATED" | "TASK_ASSIGNED";
  by?: PersonKey;
  meeting?: string;
  task?: string;
  note?: string;
  /** Reason for "The assistant did not join" (Shell.notifications.reasons). */
  reason?: string;
  /** How long ago, in milliseconds. */
  ago: number;
  read: boolean;
}[] = [
  {
    recipient: "ra",
    type: "SUMMARY_READY",
    meeting: "Entrevista com cliente",
    ago: 1 * HOUR,
    read: false,
  },
  {
    recipient: "ra",
    type: "MEETING_SHARED",
    by: "ms",
    meeting: "Reunião de equipa — Projeto Aurora",
    ago: 3 * HOUR,
    read: false,
  },
  {
    recipient: "ra",
    type: "TASK_ASSIGNED",
    by: "ms",
    task: "Enviar proposta revista com a formação em orçamento separado.",
    ago: 24 * HOUR,
    read: true,
  },
  {
    recipient: "ra",
    type: "BOT_FAILED",
    meeting: "Chamada com fornecedor",
    reason: "waitingRoom",
    ago: 48 * HOUR,
    read: true,
  },
  {
    recipient: "ra",
    type: "SUMMARY_UPDATED",
    by: "ms",
    meeting: "Revisão de proposta — cliente Norte",
    note: "Alterou 1 decisão.",
    ago: 48 * HOUR + 60_000,
    read: false,
  },
];

/** Second company, to see the isolation and the developer panel with more than one. */
export const OTHER_COMPANY = {
  name: "Outra Empresa Exemplo, S.A.",
  domain: "outra-exemplo.test",
  admin: { name: "Paulo Teixeira", email: "paulo.teixeira", jobTitle: "Diretor" },
  project: { code: "OE-001", name: "Projeto Delta", client: "Cliente Este" },
} as const;
