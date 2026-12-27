import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { MeetingStatus } from "@/generated/prisma/client";
import { RecallError } from "@/server/integrations/recall/types";
import { resetTestDb, testDb } from "@/tests/integration/db";
import { purgeDueCompanies, type PurgeRecall } from "./purge-companies";

// The final deletion of a closed company and what it still has in Recall.ai: calendars, assistants
// and recordings. An assistant or calendar Recall.ai no longer has must not block the deletion.

const TODAY = "2027-01-10";
const DUE = new Date("2027-01-10T00:00:00Z");

let companyId: string;
let memberId: string;
let meetingId: string;

/** What the job asked of Recall.ai, in order. */
let calls: string[];

/** A Recall.ai that records the requests and answers with whatever error each test wants. */
function fakeRecall(
  errors: Record<string, RecallError | Error> = {},
  statuses: Record<string, string> = {},
) {
  const run = async (call: string) => {
    calls.push(call);
    const error = errors[call];
    if (error) throw error;
  };
  const recall: PurgeRecall = {
    deleteCalendar: (id) => run(`deleteCalendar ${id}`),
    deleteBot: (id) => run(`deleteBot ${id}`),
    leaveCall: (id) => run(`leaveCall ${id}`),
    lastStatus: async (id) => {
      calls.push(`lastStatus ${id}`);
      return statuses[id] ?? null;
    },
  };
  const deleteRecording = (id: string) => run(`deleteMedia ${id}`);
  return { recall, deleteRecording };
}

async function addBot(
  recallBotId: string,
  data: {
    status?: MeetingStatus;
    recordingStartedAt?: Date;
    endedAt?: Date;
    mediaDeletedAt?: Date;
  },
) {
  await testDb.meetingBot.create({
    data: { companyId, meetingId, recallBotId, sentById: memberId, ...data },
  });
}

async function addCalendar(recallCalendarId: string, personal: boolean, status = "CONNECTED") {
  await testDb.calendarConnection.create({
    data: {
      companyId,
      memberId: personal ? memberId : null,
      connectedById: memberId,
      platform: "GOOGLE",
      recallCalendarId,
      status: status as "CONNECTED" | "DISCONNECTED",
    },
  });
}

const exists = async () => !!(await testDb.company.findUnique({ where: { id: companyId } }));

beforeEach(async () => {
  await resetTestDb();
  calls = [];
  const company = await testDb.company.create({
    data: { name: "Empresa a encerrar", status: "CLOSING", deletionScheduledAt: DUE },
  });
  companyId = company.id;
  const user = await testDb.user.create({
    data: { id: "u-encerrar", name: "Pessoa", email: "pessoa@empresa-a-encerrar.test" },
  });
  memberId = (await testDb.member.create({ data: { companyId, userId: user.id, jobTitle: "" } }))
    .id;
  meetingId = (
    await testDb.meeting.create({
      data: {
        companyId,
        title: "Reunião Teams",
        platform: "TEAMS",
        meetingUrl: "https://teams.microsoft.com/l/meetup-join/1",
        sentById: memberId,
      },
    })
  ).id;
}, 60_000);

afterAll(async () => {
  await testDb.$disconnect();
});

describe("deleting a closed company: what is in Recall.ai", () => {
  it("disconnects in Recall.ai every calendar of the company, including those already disconnected in the app", async () => {
    await addCalendar("cal-pessoal", true);
    await addCalendar("cal-convites", false);
    await addCalendar("cal-antigo", true, "DISCONNECTED");
    const { recall, deleteRecording } = fakeRecall();
    await purgeDueCompanies(testDb, TODAY, undefined, deleteRecording, { recall });
    expect(calls.sort()).toEqual([
      "deleteCalendar cal-antigo",
      "deleteCalendar cal-convites",
      "deleteCalendar cal-pessoal",
    ]);
    expect(await exists()).toBe(false);
  });

  it("a calendar Recall.ai no longer has (404) counts as disconnected", async () => {
    await addCalendar("cal-perdido", true);
    const { recall, deleteRecording } = fakeRecall({
      "deleteCalendar cal-perdido": new RecallError(404, "Not found"),
    });
    await purgeDueCompanies(testDb, TODAY, undefined, deleteRecording, { recall });
    expect(await exists()).toBe(false);
  });

  it("if Recall.ai gives another error with a calendar, the company stays for tomorrow", async () => {
    await addCalendar("cal-erro", true);
    const { recall, deleteRecording } = fakeRecall({
      "deleteCalendar cal-erro": new RecallError(500, "Erro"),
    });
    expect(await purgeDueCompanies(testDb, TODAY, undefined, deleteRecording, { recall })).toEqual(
      [],
    );
    expect(await exists()).toBe(true);
  });

  it("cancels the scheduled assistant and takes out the one in the waiting room or recording", async () => {
    await addBot("bot-agendado", { status: "SCHEDULED" });
    await addBot("bot-espera", { status: "WAITING_ROOM" });
    await addBot("bot-a-gravar", {
      status: "RECORDING",
      recordingStartedAt: new Date("2027-01-09T23:00:00Z"),
    });
    const { recall, deleteRecording } = fakeRecall();
    await purgeDueCompanies(testDb, TODAY, undefined, deleteRecording, { recall });
    expect(calls).toEqual(
      expect.arrayContaining([
        "deleteBot bot-agendado",
        "leaveCall bot-espera",
        "leaveCall bot-a-gravar",
        "deleteMedia bot-a-gravar",
      ]),
    );
    expect(calls).not.toContain("leaveCall bot-agendado");
    expect(await exists()).toBe(false);
  });

  it("a scheduled assistant that has already joined the meeting (405) leaves with leave_call", async () => {
    await addBot("bot-entrou", { status: "SCHEDULED" });
    const { recall, deleteRecording } = fakeRecall({
      "deleteBot bot-entrou": new RecallError(405, "Cannot be deleted"),
    });
    await purgeDueCompanies(testDb, TODAY, undefined, deleteRecording, { recall });
    expect(calls).toEqual(["deleteBot bot-entrou", "leaveCall bot-entrou"]);
    expect(await exists()).toBe(false);
  });

  it("an assistant Recall.ai no longer has (404) does not block the deletion", async () => {
    await addBot("bot-perdido", { status: "SCHEDULED" });
    await addBot("bot-perdido-a-gravar", {
      status: "RECORDING",
      recordingStartedAt: new Date("2027-01-09T10:00:00Z"),
    });
    const gone = new RecallError(404, "Not found");
    const { recall, deleteRecording } = fakeRecall({
      "deleteBot bot-perdido": gone,
      "leaveCall bot-perdido-a-gravar": gone,
      "deleteMedia bot-perdido-a-gravar": gone,
    });
    await purgeDueCompanies(testDb, TODAY, undefined, deleteRecording, { recall });
    expect(await exists()).toBe(false);
  });

  it("does not ask to delete the recording of assistants that never recorded or failed", async () => {
    await addBot("bot-falhou", { status: "FAILED", endedAt: new Date("2027-01-09T10:00:00Z") });
    await addBot("bot-sem-gravar", { status: "READY" });
    const { recall, deleteRecording } = fakeRecall({
      "deleteMedia bot-falhou": new RecallError(400, "Sem gravação"),
      "deleteMedia bot-sem-gravar": new RecallError(400, "Sem gravação"),
    });
    await purgeDueCompanies(testDb, TODAY, undefined, deleteRecording, { recall });
    expect(calls).toEqual([]);
    expect(await exists()).toBe(false);
  });

  it("does not ask to delete recordings that ended more than 8 days ago, nor those already deleted", async () => {
    await addBot("bot-antigo", {
      status: "READY",
      recordingStartedAt: new Date("2027-01-01T10:00:00Z"),
      endedAt: new Date("2027-01-01T11:00:00Z"),
    });
    await addBot("bot-ja-apagado", {
      status: "READY",
      recordingStartedAt: new Date("2027-01-08T10:00:00Z"),
      endedAt: new Date("2027-01-08T11:00:00Z"),
      mediaDeletedAt: new Date("2027-01-08T12:00:00Z"),
    });
    await addBot("bot-recente", {
      status: "READY",
      recordingStartedAt: new Date("2027-01-02T10:00:00Z"),
      endedAt: new Date("2027-01-02T11:00:00Z"),
    });
    const { recall, deleteRecording } = fakeRecall();
    await purgeDueCompanies(testDb, TODAY, undefined, deleteRecording, { recall });
    expect(calls).toEqual(["deleteMedia bot-recente"]);
  });

  it("on the 3rd day after the date, still undeleted, a notice goes to the developer; before that, no", async () => {
    await addCalendar("cal-erro", true);
    const { recall, deleteRecording } = fakeRecall({
      "deleteCalendar cal-erro": new RecallError(500, "Erro"),
    });
    const alerts: string[] = [];
    const alert = async (subject: string, text: string) => {
      alerts.push(`${subject} | ${text}`);
    };
    for (const day of ["2027-01-10", "2027-01-11", "2027-01-12"]) {
      await purgeDueCompanies(testDb, day, undefined, deleteRecording, { recall, alert });
    }
    expect(alerts).toEqual([]);
    await purgeDueCompanies(testDb, "2027-01-13", undefined, deleteRecording, { recall, alert });
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toContain("Empresa a encerrar");
    expect(alerts[0]).toContain("3 days ago");
    // Repeated every day until resolved.
    await purgeDueCompanies(testDb, "2027-01-14", undefined, deleteRecording, { recall, alert });
    expect(alerts).toHaveLength(2);
    expect(await exists()).toBe(true);
  });

  it("if the notice does not go out, the job continues with the other companies", async () => {
    await addCalendar("cal-erro", true);
    const other = await testDb.company.create({
      data: { name: "Outra a encerrar", status: "CLOSING", deletionScheduledAt: DUE },
    });
    const { recall, deleteRecording } = fakeRecall({
      "deleteCalendar cal-erro": new RecallError(500, "Erro"),
    });
    const purged = await purgeDueCompanies(testDb, "2027-01-20", undefined, deleteRecording, {
      recall,
      alert: async () => {
        throw new Error("Resend em baixo");
      },
    });
    expect(purged).toEqual([{ id: other.id, name: "Outra a encerrar" }]);
    expect(await exists()).toBe(true);
  });

  it("an assistant the app believes is in a meeting, but Recall.ai says has left, does not block", async () => {
    await addBot("bot-ja-saiu", { status: "RECORDING" });
    const { recall, deleteRecording } = fakeRecall(
      { "leaveCall bot-ja-saiu": new RecallError(400, "Bot already left") },
      { "bot-ja-saiu": "done" },
    );
    await purgeDueCompanies(testDb, TODAY, undefined, deleteRecording, { recall });
    expect(calls).toEqual(["leaveCall bot-ja-saiu", "lastStatus bot-ja-saiu"]);
    expect(await exists()).toBe(false);
  });

  it("if Recall.ai refuses to remove an assistant still in the meeting, the company stays for tomorrow", async () => {
    await addBot("bot-preso", { status: "RECORDING" });
    const { recall, deleteRecording } = fakeRecall(
      { "leaveCall bot-preso": new RecallError(400, "Erro") },
      { "bot-preso": "in_call_recording" },
    );
    expect(await purgeDueCompanies(testDb, TODAY, undefined, deleteRecording, { recall })).toEqual(
      [],
    );
    expect(await exists()).toBe(true);
  });

  it("a Recall.ai error when cancelling a scheduled assistant leaves the company for tomorrow", async () => {
    await addBot("bot-erro", { status: "SCHEDULED" });
    const { recall, deleteRecording } = fakeRecall({
      "deleteBot bot-erro": new RecallError(500, "Erro"),
    });
    expect(await purgeDueCompanies(testDb, TODAY, undefined, deleteRecording, { recall })).toEqual(
      [],
    );
    expect(calls).not.toContain("lastStatus bot-erro");
    expect(await exists()).toBe(true);
  });

  it("a Recall.ai error when deleting a recent recording leaves the company for tomorrow", async () => {
    await addBot("bot-gravou", {
      status: "READY",
      recordingStartedAt: new Date("2027-01-08T10:00:00Z"),
      endedAt: new Date("2027-01-08T11:00:00Z"),
    });
    const { recall, deleteRecording } = fakeRecall({
      "deleteMedia bot-gravou": new RecallError(500, "Erro"),
    });
    expect(await purgeDueCompanies(testDb, TODAY, undefined, deleteRecording, { recall })).toEqual(
      [],
    );
    expect(await exists()).toBe(true);
  });

  it("the recording of an assistant that has just left: deletion is attempted, but an error does not block", async () => {
    await addBot("bot-saiu-agora", {
      status: "RECORDING",
      recordingStartedAt: new Date("2027-01-09T23:00:00Z"),
    });
    const { recall, deleteRecording } = fakeRecall({
      "deleteMedia bot-saiu-agora": new RecallError(400, "In progress"),
    });
    await purgeDueCompanies(testDb, TODAY, undefined, deleteRecording, { recall });
    expect(calls).toEqual(["leaveCall bot-saiu-agora", "deleteMedia bot-saiu-agora"]);
    expect(await exists()).toBe(false);
  });

  it("an assistant with no recorded end that started recording more than 8 days ago is not touched", async () => {
    await addBot("bot-sem-fim", {
      status: "PROCESSING",
      recordingStartedAt: new Date("2027-01-01T10:00:00Z"),
    });
    const { recall, deleteRecording } = fakeRecall();
    await purgeDueCompanies(testDb, TODAY, undefined, deleteRecording, { recall });
    expect(calls).toEqual([]);
    expect(await exists()).toBe(false);
  });

  it("companies that are not closing are not touched in Recall.ai", async () => {
    await testDb.company.update({ where: { id: companyId }, data: { status: "SUSPENDED" } });
    await addCalendar("cal-suspensa", true);
    await addBot("bot-suspensa", { status: "SCHEDULED" });
    const { recall, deleteRecording } = fakeRecall();
    expect(await purgeDueCompanies(testDb, TODAY, undefined, deleteRecording, { recall })).toEqual(
      [],
    );
    expect(calls).toEqual([]);
    expect(await exists()).toBe(true);
  });
});
