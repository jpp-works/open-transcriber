import type { MeetingPlatform, Prisma, TaskStatus } from "../../generated/prisma/client";
import { PEOPLE, type PersonKey } from "./example-company";

// Fictitious meetings, transcripts, summaries and tasks for the demo. Each meeting falls on the
// weekday and time of the Calendar plan, the same ones as the simulated calendars: this week if it
// has already happened, otherwise the previous one. Due dates count from today.

type Tx = Prisma.TransactionClient;

/** [speaker, "hh:mm:ss", text] */
type Line = [string, string, string];

type DemoMeeting = {
  key: string;
  title: string;
  platform: MeetingPlatform;
  /** Project code (PROJECTS). */
  project: string | null;
  sender: PersonKey;
  /** Weekday in the Calendar plan (1 = Monday … 5 = Friday). */
  weekday: number;
  time: string;
  minutes: number;
  failed?: boolean;
  lines: Line[];
  paragraphs: string[];
  /** [text, transcript line where it was said] */
  decisions: [string, number][];
};

/** External people (fictitious), with emails on .test domains. */
const EXTERNAL: Record<string, string | null> = {
  "Carla Nunes": "carla.nunes@cliente-norte.test",
  "Pedro Lopes": "pedro.lopes@cliente-norte.test",
  "Ana Teixeira": "ana.teixeira@cliente-sul.test",
  "Paulo Reis": "paulo.reis@cliente-sul.test",
  // No email: Recall.ai does not always know it.
  "Filipa Matos": null,
};

export const DEMO_MEETINGS: DemoMeeting[] = [
  {
    key: "ent",
    title: "Entrevista com cliente",
    platform: "TEAMS",
    project: "2026-021",
    sender: "ra",
    weekday: 4,
    time: "14:00",
    minutes: 52,
    lines: [
      [
        "Sofia Rocha",
        "00:02:10",
        "Queríamos perceber como a vossa equipa usa o portal no dia a dia.",
      ],
      [
        "Ana Teixeira",
        "00:04:35",
        "Sobretudo para consultar faturas. O problema é encontrar as antigas, a pesquisa não ajuda nada.",
      ],
      [
        "Ana Teixeira",
        "00:11:20",
        "Depois exportamos tudo para Excel para fazer o reporte mensal à direção.",
      ],
      [
        "Rui Almeida",
        "00:18:02",
        "Se a exportação já viesse no formato do reporte, poupava-vos esse passo?",
      ],
      ["Ana Teixeira", "00:18:30", "Sem dúvida. E se desse para agendar o envio, melhor ainda."],
    ],
    paragraphs: [
      "A cliente descreveu como a equipa usa hoje o portal e onde perde mais tempo: a pesquisa de faturas antigas e a exportação para Excel para o reporte mensal.",
    ],
    decisions: [["Preparar um exemplo de exportação no formato do reporte mensal.", 3]],
  },
  {
    key: "daily2",
    title: "Daily — Projeto Aurora",
    platform: "TEAMS",
    project: "2026-014",
    sender: "ms",
    weekday: 4,
    time: "09:00",
    minutes: 18,
    lines: [
      [
        "Marta Silva",
        "00:00:40",
        "Bom dia. Vamos rápido: o que ficou feito ontem e o que está bloqueado.",
      ],
      [
        "Tiago Moreira",
        "00:02:15",
        "O ambiente de testes já voltou. Faltam os testes de integração com o ERP.",
      ],
      [
        "Joana Faria",
        "00:05:50",
        "Proponho passar o deploy para segunda, para não arriscar antes do fim de semana.",
      ],
    ],
    paragraphs: [
      "O ambiente de testes voltou a estar disponível. O deploy da versão 2.3 passa para segunda-feira.",
    ],
    decisions: [["O deploy da versão 2.3 passa para segunda-feira.", 2]],
  },
  {
    key: "pla",
    title: "Planeamento do trimestre",
    platform: "GOOGLE_MEET",
    project: null,
    sender: "ra",
    weekday: 3,
    time: "11:30",
    minutes: 61,
    lines: [
      [
        "Rui Almeida",
        "00:01:30",
        "A ideia é sairmos daqui com três prioridades fechadas para o trimestre.",
      ],
      [
        "Sofia Rocha",
        "00:09:12",
        "O Portal de clientes tem de ser o primeiro. O cliente Sul já tem data de lançamento.",
      ],
      [
        "Tiago Moreira",
        "00:22:40",
        "A migração do ERP só arranca se tivermos o fornecedor contratado até dezembro.",
      ],
      [
        "Marta Silva",
        "00:40:05",
        "E a formação interna? Precisamos de orçamento próprio para isso.",
      ],
      ["Rui Almeida", "00:41:00", "Levo a proposta de orçamento à direção na próxima reunião."],
    ],
    paragraphs: [
      "Fechadas as três prioridades do trimestre: lançamento do Portal de clientes, migração do ERP e formação interna. O orçamento da formação ainda tem de ser aprovado pela direção.",
    ],
    decisions: [
      ["Prioridades do trimestre: Portal de clientes, migração do ERP e formação interna.", 0],
      ["O Portal de clientes é o primeiro a avançar.", 1],
    ],
  },
  {
    key: "daily1",
    title: "Daily — Projeto Aurora",
    platform: "TEAMS",
    project: "2026-014",
    sender: "ms",
    weekday: 3,
    time: "09:00",
    minutes: 15,
    lines: [
      ["Marta Silva", "00:00:30", "Bom dia a todos. Alguma coisa bloqueada?"],
      [
        "Tiago Moreira",
        "00:01:10",
        "O ambiente de testes está em baixo desde ontem à tarde. Já abri um pedido ao suporte.",
      ],
    ],
    paragraphs: ["O ambiente de testes está em baixo. O Tiago acompanha o pedido ao suporte."],
    decisions: [],
  },
  {
    key: "forn",
    title: "Chamada com fornecedor",
    platform: "TEAMS",
    project: "2026-009",
    sender: "ra",
    weekday: 2,
    time: "16:00",
    minutes: 45,
    failed: true,
    lines: [],
    paragraphs: [],
    decisions: [],
  },
  {
    key: "pon",
    title: "Ponto de situação semanal",
    platform: "TEAMS",
    project: "2026-014",
    sender: "ra",
    weekday: 2,
    time: "10:00",
    minutes: 47,
    lines: [
      [
        "Marta Silva",
        "00:03:00",
        "Estamos dentro do prazo em todas as frentes, menos na integração.",
      ],
      [
        "Rui Almeida",
        "00:07:45",
        "A integração depende do fornecedor do ERP. Se escorregar, escorrega tudo.",
      ],
      [
        "Carla Nunes",
        "00:21:10",
        "Do nosso lado, gostávamos de um relatório de progresso de quinze em quinze dias.",
      ],
    ],
    paragraphs: [
      "O Projeto Aurora está dentro do prazo. O principal risco é a dependência do fornecedor do ERP. O cliente pede um relatório de progresso quinzenal.",
    ],
    decisions: [["Relatório de progresso quinzenal para o cliente Norte.", 2]],
  },
  {
    key: "rev",
    title: "Revisão de proposta — cliente Norte",
    platform: "TEAMS",
    project: "2026-014",
    sender: "ra",
    weekday: 1,
    time: "14:00",
    minutes: 58,
    lines: [
      [
        "Marta Silva",
        "00:01:12",
        "Obrigada a todos. O objetivo hoje é fechar o âmbito da segunda fase e perceber o que falta para avançar.",
      ],
      [
        "Carla Nunes",
        "00:03:40",
        "Do nosso lado o âmbito está bem. Só pedíamos que a formação viesse num orçamento à parte, para conseguirmos aprovar mais depressa.",
      ],
      [
        "Rui Almeida",
        "00:05:02",
        "Faz sentido. Separamos a formação e enviamos a proposta revista até sexta.",
      ],
      [
        "Carla Nunes",
        "00:12:45",
        "Outra coisa: era possível antecipar o primeiro módulo para o fim de janeiro? Temos uma auditoria em fevereiro.",
      ],
      [
        "Marta Silva",
        "00:14:10",
        "Conseguimos o dia 29 de janeiro se o kick-off for até ao fim deste mês.",
      ],
      [
        "Pedro Lopes",
        "00:31:20",
        "Quanto ao pagamento, preferimos faturação mensal em vez de marcos.",
      ],
      [
        "Rui Almeida",
        "00:33:05",
        "Vamos avaliar internamente e voltamos a falar na próxima semana.",
      ],
    ],
    paragraphs: [
      "A equipa reviu com o cliente Norte a proposta para a segunda fase do Projeto Aurora. O cliente aceitou o âmbito geral, mas pediu para separar a componente de formação num orçamento à parte e para antecipar a entrega do primeiro módulo para o fim de janeiro.",
      "Ficou por fechar o modelo de pagamento: o cliente prefere faturação mensal, a equipa propôs pagamento por marcos. As duas partes voltam a falar na próxima semana, depois de a proposta revista ser enviada.",
    ],
    decisions: [
      ["A formação passa a um orçamento separado.", 2],
      ["Entrega do primeiro módulo antecipada para 29 de janeiro.", 4],
      ["Próxima reunião na semana de 16 de novembro.", 6],
    ],
  },
  {
    key: "eq",
    title: "Reunião de equipa — Projeto Aurora",
    platform: "TEAMS",
    project: "2026-014",
    sender: "ms",
    weekday: 1,
    time: "09:30",
    minutes: 44,
    lines: [
      ["Marta Silva", "00:02:00", "Esta semana o foco é a integração com o ERP."],
      ["Joana Faria", "00:06:30", "Fico eu com os testes de integração."],
      ["Tiago Moreira", "00:08:15", "Então pego na documentação da API, que está atrasada."],
    ],
    paragraphs: [
      "Plano da semana revisto. A Joana fica com os testes de integração e o Tiago com a documentação da API.",
    ],
    decisions: [
      ["A Joana fica com os testes de integração e o Tiago com a documentação da API.", 2],
    ],
  },
  {
    key: "ret",
    title: "Retrospetiva da equipa",
    platform: "TEAMS",
    project: "2026-014",
    sender: "ms",
    weekday: 5,
    time: "15:00",
    minutes: 55,
    lines: [
      [
        "Joana Faria",
        "00:05:20",
        "Correu bem a comunicação com o cliente. Correu mal o prazo das estimativas.",
      ],
      [
        "Tiago Moreira",
        "00:12:00",
        "Precisamos de rever as estimativas antes de as enviar ao cliente.",
      ],
    ],
    paragraphs: [
      "A equipa destacou a boa comunicação com o cliente. A melhorar: rever as estimativas antes de as enviar.",
    ],
    decisions: [["As estimativas passam a ser revistas antes de seguirem para o cliente.", 1]],
  },
  {
    key: "ali",
    title: "Alinhamento com direção",
    platform: "TEAMS",
    project: null,
    sender: "ra",
    weekday: 4,
    time: "17:00",
    minutes: 41,
    lines: [
      [
        "Rui Almeida",
        "00:03:30",
        "Trago o ponto de situação dos três projetos e o orçamento da formação.",
      ],
      ["Filipa Matos", "00:15:40", "O orçamento da formação fica para o planeamento do trimestre."],
    ],
    paragraphs: [
      "Ponto de situação dos três projetos. O orçamento da formação passa para o planeamento do trimestre.",
    ],
    decisions: [["O orçamento da formação passa para o planeamento do trimestre.", 1]],
  },
  {
    key: "sul",
    title: "Apresentação ao cliente Sul",
    platform: "ZOOM",
    project: "2026-021",
    sender: "sr",
    weekday: 5,
    time: "10:30",
    minutes: 38,
    lines: [
      ["Sofia Rocha", "00:04:00", "Hoje mostramos o primeiro protótipo do portal."],
      ["Paulo Reis", "00:19:30", "Gostámos. A pesquisa de faturas é o que mais nos interessa."],
    ],
    paragraphs: [
      "Apresentado o primeiro protótipo do portal. O cliente quer prioridade na pesquisa de faturas.",
    ],
    decisions: [["A pesquisa de faturas passa a ser a prioridade do portal.", 1]],
  },
];

/**
 * Tasks: owner, who assigned it, due date in days from today (null: none), status, project,
 * meeting, text and details.
 */
const DEMO_TASKS: [
  PersonKey,
  PersonKey,
  number | null,
  TaskStatus,
  string | null,
  string | null,
  string,
  string?,
][] = [
  [
    "ra",
    "ra",
    1,
    "TODO",
    "2026-014",
    "rev",
    "Enviar proposta revista com a formação em orçamento separado",
  ],
  ["ra", "ra", -2, "DOING", null, "pla", "Levar a proposta de orçamento da formação à direção"],
  [
    "ra",
    "sr",
    7,
    "TODO",
    "2026-021",
    "ent",
    "Preparar exemplo de exportação no formato do reporte mensal",
    "A Ana Teixeira enviou o modelo atual por email.",
  ],
  ["ra", "ms", null, "TODO", "2026-014", "ret", "Rever estimativas antes de as enviar ao cliente"],
  [
    "ra",
    "ra",
    1,
    "TODO",
    "2026-009",
    null,
    "Remarcar a chamada com o fornecedor do ERP",
    "O assistente não entrou na última chamada: ninguém o aceitou na sala de espera.",
  ],
  ["ra", "ra", -6, "DONE", null, "ali", "Enviar ponto de situação dos três projetos à direção"],
  [
    "ms",
    "ra",
    4,
    "DOING",
    "2026-014",
    "rev",
    "Avaliar faturação mensal vs. pagamento por marcos",
    "Ver com a contabilidade o impacto na tesouraria.",
  ],
  ["ms", "ra", 8, "TODO", "2026-014", "rev", "Confirmar data do kick-off da segunda fase"],
  ["tm", "ra", 18, "TODO", "2026-009", "pla", "Contratar o fornecedor do ERP até dezembro"],
  ["ms", "ra", -3, "DONE", "2026-014", "rev", "Marcar próxima reunião com o cliente Norte"],
  ["jf", "ms", -1, "DOING", "2026-014", "eq", "Testes de integração com o ERP"],
  ["tm", "ms", 5, "TODO", "2026-014", "eq", "Pôr em dia a documentação da API"],
  [
    "ms",
    "ms",
    12,
    "TODO",
    "2026-014",
    "pon",
    "Enviar relatório de progresso quinzenal ao cliente Norte",
  ],
  ["jf", "ms", -7, "DONE", "2026-014", "eq", "Rever plano de testes da versão 2.3"],
  ["tm", "ms", -8, "DONE", "2026-014", "ret", "Atualizar o quadro de estimativas"],
];

const URL: Record<MeetingPlatform, (key: string) => string> = {
  TEAMS: (key) =>
    `https://teams.microsoft.com/l/meetup-join/19%3ameeting_demo-${key}%40thread.v2/0`,
  GOOGLE_MEET: (key) => `https://meet.google.com/dem-${key.slice(0, 4)}-xyz`,
  ZOOM: (key) => `https://us02web.zoom.us/j/9${key.length}000${key.charCodeAt(0)}`,
};

const msOf = (clock: string) => {
  const [h, m, s] = clock.split(":").map(Number);
  return ((h! * 60 + m!) * 60 + s!) * 1000;
};

/** Day (YYYY-MM-DD) in the company's time zone. */
const dayIn = (at: Date, timeZone: string) =>
  new Intl.DateTimeFormat("en-CA", { timeZone }).format(at);

function addDays(day: string, days: number) {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** The instant of "YYYY-MM-DD HH:MM" in the given time zone. */
function zoned(day: string, time: string, timeZone: string) {
  const guess = new Date(`${day}T${time}:00Z`);
  const shown = new Date(guess.toLocaleString("en-US", { timeZone }));
  const asUtc = new Date(guess.toLocaleString("en-US", { timeZone: "UTC" }));
  return new Date(guess.getTime() - (shown.getTime() - asUtc.getTime()));
}

/**
 * The start of a meeting: on its weekday this week, if it has already ended; otherwise, on the
 * same day of the previous week.
 */
function startOf(meeting: DemoMeeting, now: Date, timeZone: string) {
  const today = dayIn(now, timeZone);
  const weekday = new Date(`${today}T12:00:00Z`).getUTCDay() || 7;
  const day = addDays(today, meeting.weekday - weekday);
  const start = zoned(day, meeting.time, timeZone);
  return start.getTime() + meeting.minutes * 60_000 <= now.getTime()
    ? start
    : zoned(addDays(day, -7), meeting.time, timeZone);
}

export async function seedDemoContent(
  tx: Tx,
  {
    companyId,
    members,
    now,
    timeZone,
  }: {
    companyId: string;
    members: Record<PersonKey, { id: string }>;
    now: Date;
    timeZone: string;
  },
) {
  const projects = new Map(
    (await tx.project.findMany({ where: { companyId } })).map((p) => [p.code, p.id]),
  );
  const meetingIds = new Map<string, string>();

  for (const m of DEMO_MEETINGS) {
    const startAt = startOf(m, now, timeZone);
    const endAt = new Date(startAt.getTime() + m.minutes * 60_000);
    const senderId = members[m.sender].id;
    const meeting = await tx.meeting.create({
      data: {
        companyId,
        projectId: m.project ? projects.get(m.project)! : null,
        title: m.title,
        platform: m.platform,
        meetingUrl: URL[m.platform](m.key),
        status: m.failed ? "FAILED" : "READY",
        failureCode: m.failed ? "waitingRoom" : null,
        sentById: senderId,
        startAt,
        endAt,
        recordedSeconds: m.failed ? 0 : m.minutes * 60,
        language: m.failed ? null : "pt",
        summaryState: m.failed ? null : "DONE",
        summaryStateAt: m.failed ? null : endAt,
        createdAt: new Date(startAt.getTime() - 60_000),
      },
    });
    meetingIds.set(m.key, meeting.id);
    if (m.failed) continue;

    // Participants: whoever spoke (colleagues by email; external people with their own) and whoever
    // sent the assistant.
    const speakers = [...new Set([PEOPLE[m.sender].name, ...m.lines.map((l) => l[0])])];
    await tx.meetingParticipant.createMany({
      data: speakers.map((name) => {
        const key = (Object.keys(PEOPLE) as PersonKey[]).find((k) => PEOPLE[k].name === name);
        return {
          companyId,
          meetingId: meeting.id,
          name,
          email: key ? null : (EXTERNAL[name] ?? null),
          isHost: key === m.sender,
          memberId: key ? members[key].id : null,
        };
      }),
    });
    await tx.transcriptSegment.createMany({
      data: m.lines.map(([speaker, clock, text], position) => {
        const startMs = msOf(clock);
        const next = m.lines[position + 1];
        return {
          companyId,
          meetingId: meeting.id,
          position,
          speaker,
          startMs,
          endMs: next ? Math.max(startMs + 1000, msOf(next[1]) - 500) : startMs + 8000,
          text,
        };
      }),
    });
    const decisions: {
      text: string;
      speaker: string;
      startMs: number;
      origin: "AI" | "EDITED";
      byId: string | null;
    }[] = m.decisions.map(([text, line]) => ({
      text,
      speaker: m.lines[line]![0],
      startMs: msOf(m.lines[line]![1]),
      origin: "AI",
      byId: null,
    }));
    await tx.summaryVersion.create({
      data: {
        companyId,
        meetingId: meeting.id,
        number: 1,
        changes: [{ code: "aiGenerated" }],
        paragraphs: m.paragraphs,
        decisions,
        model: "demonstração",
        createdAt: new Date(endAt.getTime() + 2 * 60_000),
      },
    });
    let current = decisions;
    // "Revisão de proposta": Marta changed the 3rd decision the next day (version 2).
    if (m.key === "rev") {
      current = decisions.map((d, i) =>
        i === 2
          ? {
              ...d,
              text: "Próxima reunião marcada para terça, às 10:00.",
              origin: "EDITED" as const,
              byId: members.ms.id as string | null,
            }
          : d,
      );
      await tx.summaryVersion.create({
        data: {
          companyId,
          meetingId: meeting.id,
          number: 2,
          authorId: members.ms.id,
          changes: [{ code: "decisionsChanged", count: 1 }],
          paragraphs: m.paragraphs,
          decisions: current,
          createdAt: new Date(endAt.getTime() + 19 * 60 * 60_000),
        },
      });
    }
    await tx.decision.createMany({
      data: current.map((d, i) => ({
        companyId,
        meetingId: meeting.id,
        position: i + 1,
        text: d.text,
        speaker: d.speaker,
        startMs: d.startMs,
        origin: d.origin,
        byId: d.byId,
      })),
    });
  }

  const today = dayIn(now, timeZone);
  const taskIds = new Map<string, string>();
  for (const [owner, by, due, status, project, meeting, text, notes] of DEMO_TASKS) {
    const task = await tx.task.create({
      data: {
        companyId,
        text,
        ownerId: members[owner].id,
        createdById: members[by].id,
        dueDate: due === null ? null : new Date(`${addDays(today, due)}T00:00:00Z`),
        notes: notes ?? null,
        status,
        doneAt: status === "DONE" ? new Date(now.getTime() - 24 * 60 * 60_000) : null,
        projectId: project ? projects.get(project)! : null,
        meetingId: meeting ? meetingIds.get(meeting)! : null,
      },
    });
    taskIds.set(text, task.id);
  }

  // The bell notifications now point to the demo's meetings and tasks.
  const byTitle = new Map(DEMO_MEETINGS.map((m) => [m.title, meetingIds.get(m.key)!]));
  for (const n of await tx.notification.findMany({ where: { companyId } })) {
    const data = (n.data ?? {}) as { meeting?: string; task?: string };
    const meetingId = data.meeting ? byTitle.get(data.meeting) : undefined;
    const taskId = data.task
      ? [...taskIds.entries()].find(([text]) => data.task!.startsWith(text))?.[1]
      : undefined;
    if (meetingId) {
      await tx.notification.update({
        where: { id: n.id },
        data: { entityType: "Meeting", entityId: meetingId },
      });
    } else if (taskId) {
      await tx.notification.update({
        where: { id: n.id },
        data: { entityType: "Task", entityId: taskId },
      });
    }
  }
  // So that whoever enters as PM (Marta) or User (Joana) also has something to read.
  const hour = 60 * 60_000;
  await tx.notification.createMany({
    data: [
      {
        companyId,
        recipientId: members.ms.id,
        type: "SUMMARY_READY" as const,
        entityType: "Meeting",
        entityId: meetingIds.get("daily2")!,
        data: { meeting: "Daily — Projeto Aurora" },
        createdAt: new Date(now.getTime() - 2 * hour),
      },
      {
        companyId,
        recipientId: members.ms.id,
        type: "TASK_ASSIGNED" as const,
        entityType: "Task",
        entityId: taskIds.get("Avaliar faturação mensal vs. pagamento por marcos")!,
        data: { by: members.ra.id, task: "Avaliar faturação mensal vs. pagamento por marcos" },
        createdAt: new Date(now.getTime() - 26 * hour),
      },
      {
        companyId,
        recipientId: members.jf.id,
        type: "TASK_ASSIGNED" as const,
        entityType: "Task",
        entityId: taskIds.get("Testes de integração com o ERP")!,
        data: { by: members.ms.id, task: "Testes de integração com o ERP" },
        createdAt: new Date(now.getTime() - 3 * hour),
      },
      {
        companyId,
        recipientId: members.jf.id,
        type: "SUMMARY_READY" as const,
        entityType: "Meeting",
        entityId: meetingIds.get("daily2")!,
        data: { meeting: "Daily — Projeto Aurora" },
        createdAt: new Date(now.getTime() - 2 * hour),
      },
    ],
  });

  // An auto-sharing rule.
  const rule = await tx.sharingRule.create({
    data: {
      companyId,
      kind: "PROJECT",
      projectId: projects.get("2026-014")!,
      includeTasks: true,
    },
  });
  await tx.sharingRulePerson.createMany({
    data: [members.ms.id, members.sr.id].map((memberId) => ({
      companyId,
      ruleId: rule.id,
      memberId,
    })),
  });

  return { meetingIds };
}
