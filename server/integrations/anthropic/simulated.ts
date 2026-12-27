import type {
  BriefClient,
  BriefInput,
  PersonalInput,
  PersonalOutput,
  SummaryClient,
  SummaryInput,
  SummaryOutput,
} from "./types";

// Simulated Claude: the same contract as the real one, without network or costs. Used by the tests,
// for developing without a key and for the demo. Reads the transcript with simple rules: decisions
// in utterances with "decidimos"/"combinado"/"fica", tasks in utterances with a commitment ("até",
// "trato", "enviamos"), due the following Friday if the utterance mentions it. Fictitious texts, in
// the requested language.

const TEXTS = {
  pt: {
    title: "Revisão de proposta",
    paragraphs: (speakers: string) => [
      `Reunião entre ${speakers}. Foram revistos os pontos em aberto e combinados os próximos passos.`,
      "Este resumo foi gerado em modo simulado, a partir das falas da transcrição.",
    ],
  },
  en: {
    title: "Proposal review",
    paragraphs: (speakers: string) => [
      `Meeting between ${speakers}. The open points were reviewed and the next steps agreed.`,
      "This summary was generated in simulated mode, from the transcript lines.",
    ],
  },
};

const DECISION = /\b(decidimos|decidido|combinado|fica separad\w*|agreed|decided)\b/i;
const TASK = /\b(até|trato|enviamos|envio|will send|by friday|i'll)\b/i;
const FRIDAY = /\b(sexta|friday)\b/i;

/** The Friday after the meeting day (YYYY-MM-DD). */
function nextFriday(date: string) {
  const day = new Date(`${date}T12:00:00Z`);
  const add = (5 - day.getUTCDay() + 7) % 7 || 7;
  day.setUTCDate(day.getUTCDate() + add);
  return day.toISOString().slice(0, 10);
}

const firstSentence = (text: string) => (text.split(/(?<=[.!?])\s/)[0] ?? text).trim();

export class SimulatedSummaryClient implements SummaryClient, BriefClient {
  async summarize(input: SummaryInput) {
    const texts = input.language === "en" ? TEXTS.en : TEXTS.pt;
    const speakers = [...new Set(input.segments.map((s) => s.speaker))];
    const list =
      speakers.length > 1
        ? `${speakers.slice(0, -1).join(", ")} ${input.language === "en" ? "and" : "e"} ${speakers.at(-1)}`
        : (speakers[0] ?? "—");
    const ownerOf = (speaker: string) =>
      input.colleagues.find((c) => c.name.toLowerCase() === speaker.toLowerCase())?.key ?? null;

    const output: SummaryOutput = {
      title: input.meeting.titleIsDefault ? texts.title : null,
      paragraphs: input.segments.length ? texts.paragraphs(list) : [],
      decisions: !input.include.decisions
        ? []
        : input.segments
            .filter((s) => DECISION.test(s.text))
            .map((s) => ({ text: firstSentence(s.text), segment: s.position })),
      tasks: !input.include.tasks
        ? []
        : input.segments
            .filter((s) => TASK.test(s.text))
            .map((s) => ({
              text: firstSentence(s.text),
              owner: ownerOf(s.speaker),
              dueDate: FRIDAY.test(s.text) ? nextFriday(input.meeting.date) : null,
              notes: null,
              // The speaker is not a colleague: listed as "Mentioned".
              mentioned: ownerOf(s.speaker) ? null : s.speaker,
            })),
    };
    return { output, model: "simulado" };
  }

  /** Simulated "For me": the person's utterances (by name) and the commitments they made. */
  async personal(input: PersonalInput) {
    const en = input.language === "en";
    const mine = input.segments.filter(
      (s) => s.speaker.toLowerCase() === input.person.name.toLowerCase(),
    );
    const output: PersonalOutput = {
      paragraph: mine.length
        ? en
          ? `You spoke ${mine.length} ${mine.length === 1 ? "time" : "times"} in this meeting. This summary was generated in simulated mode.`
          : `Falaste ${mine.length} ${mine.length === 1 ? "vez" : "vezes"} nesta reunião. Este resumo foi gerado em modo simulado.`
        : en
          ? "Nothing in this meeting mentions you directly. This summary was generated in simulated mode."
          : "Nada nesta reunião te menciona diretamente. Este resumo foi gerado em modo simulado.",
      yours: mine.filter((s) => TASK.test(s.text)).map((s) => firstSentence(s.text)),
      mentions: mine.slice(0, 6).map((s) => ({ segment: s.position, quote: s.text })),
      relevant: input.segments
        .filter((s) => DECISION.test(s.text))
        .slice(0, 4)
        .map((s) => firstSentence(s.text)),
    };
    return { output, model: "simulado" };
  }

  /** Simulated brief: the project name and the first line of each document. */
  async brief(input: BriefInput) {
    const pt = input.language !== "en";
    const lines = [
      pt ? "O que é o projeto" : "What the project is",
      `${input.project.code} · ${input.project.name}${input.project.client ? ` (${input.project.client})` : ""}`,
      "",
      pt ? "Documentos lidos" : "Documents read",
      ...input.documents.map((d) => `${d.name}: ${d.text.split("\n")[0]!.slice(0, 200)}`),
    ];
    return { text: lines.join("\n"), model: "simulated" };
  }
}
