import { createTranslator } from "next-intl";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { notificationItems } from "@/components/shell/notification-items";
import en from "@/messages/en.json";
import pt from "@/messages/pt.json";
import { writeSeed } from "@/prisma/seed/write";
import { resetTestDb, testDb } from "@/tests/integration/db";
import {
  countUnreadNotifications,
  loadNotifications,
  markNotificationsRead,
} from "./notifications";
import { scopeToCompany, type ScopedDb } from "./scoped";

// The bell with the seed data: Rui has 5 notifications, 3 unread. The seed runs "now" (Thursday, 12
// Nov 2026, 15:00) so the times match.

const NOW = new Date("2026-11-12T15:00:00Z");
let db: ScopedDb;
let otherDb: ScopedDb;
let rui: string;

const items = async (memberId: string, locale: "pt" | "en" = "pt") => {
  const t = createTranslator({
    locale,
    messages: locale === "pt" ? pt : en,
    namespace: "Shell.notifications",
  });
  return notificationItems(await loadNotifications(db, memberId), t, locale, NOW);
};

beforeAll(async () => {
  await resetTestDb();
  const { exampleId, otherId } = await writeSeed(
    testDb,
    { regular: "x", temporary: "y" },
    "developer@transcriber.test",
    NOW,
  );
  db = scopeToCompany(testDb, exampleId);
  otherDb = scopeToCompany(testDb, otherId);
  rui = (
    await testDb.member.findFirstOrThrow({
      where: { companyId: exampleId, user: { name: "Rui Almeida" } },
    })
  ).id;
}, 120_000);

afterAll(async () => {
  await testDb.$disconnect();
});

describe("bell", () => {
  it("the example notifications, newest to oldest", async () => {
    expect((await items(rui)).map((n) => [n.title, n.note ?? null, n.when, n.unread])).toEqual([
      ["Resumo pronto: Entrevista com cliente", null, "Há 1 hora", true],
      [
        "Marta Silva partilhou «Reunião de equipa — Projeto Aurora» contigo",
        null,
        "Há 3 horas",
        true,
      ],
      [
        "Marta Silva atribuiu-te uma tarefa",
        "Enviar proposta revista com a formação em orçamento separado.",
        "Ontem",
        false,
      ],
      [
        "O assistente não entrou em «Chamada com fornecedor»",
        "Ninguém o aceitou na sala de espera durante 10 minutos.",
        "Ter, 10 nov",
        false,
      ],
      [
        "Marta Silva atualizou o resumo de «Revisão de proposta — cliente Norte»",
        "Alterou 1 decisão.",
        "Ter, 10 nov",
        true,
      ],
    ]);
    expect(await countUnreadNotifications(db, rui)).toBe(3);
  });

  it("in English", async () => {
    expect((await items(rui, "en")).map((n) => [n.title, n.when])).toEqual([
      ["Summary ready: Entrevista com cliente", "1 hour ago"],
      ["Marta Silva shared “Reunião de equipa — Projeto Aurora” with you", "3 hours ago"],
      ["Marta Silva assigned you a task", "Yesterday"],
      ["The assistant did not join “Chamada com fornecedor”", "Tue, 10 Nov"],
      ["Marta Silva updated the summary of “Revisão de proposta — cliente Norte”", "Tue, 10 Nov"],
    ]);
  });

  it("each type opens the right screen", async () => {
    expect((await items(rui)).map((n) => n.href)).toEqual([
      "/history",
      "/history",
      "/tasks",
      "/history",
      "/history",
    ]);
  });

  it("marking one and then all as read", async () => {
    const [first] = await loadNotifications(db, rui);
    expect(await markNotificationsRead(db, rui, [first!.id], NOW)).toBe(1);
    expect(await countUnreadNotifications(db, rui)).toBe(2);
    expect(await markNotificationsRead(db, rui, "all", NOW)).toBe(2);
    expect(await countUnreadNotifications(db, rui)).toBe(0);
  });

  it("another company cannot see or mark this one's notifications", async () => {
    expect(await loadNotifications(otherDb, rui)).toEqual([]);
    const [first] = await loadNotifications(db, rui);
    expect(await markNotificationsRead(otherDb, rui, [first!.id], NOW)).toBe(0);
  });
});
