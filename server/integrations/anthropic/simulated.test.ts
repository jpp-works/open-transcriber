import { describe, expect, it } from "vitest";
import { SimulatedSummaryClient } from "./simulated";
import type { PersonalInput } from "./types";

// Simulated "For me" summary (demo and tests): the number of times the person spoke.

function input(language: string, times: number): PersonalInput {
  return {
    language,
    person: { name: "Joana Faria", email: "joana@exemplo.test", jobTitle: "Engenheira" },
    instructions: null,
    meeting: { title: "Revisão de proposta", date: "2026-11-09", weekday: "seg" },
    segments: Array.from({ length: times }, (_, i) => ({
      position: i + 1,
      speaker: "Joana Faria",
      startMs: i * 1000,
      text: "Concordo com a proposta.",
    })),
  };
}

describe('simulated "For me" summary', () => {
  const client = new SimulatedSummaryClient();

  it('says "1 vez" when the person spoke once and "vezes" when they spoke more', async () => {
    expect((await client.personal(input("pt", 1))).output.paragraph).toBe(
      "Falaste 1 vez nesta reunião. Este resumo foi gerado em modo simulado.",
    );
    expect((await client.personal(input("pt", 2))).output.paragraph).toBe(
      "Falaste 2 vezes nesta reunião. Este resumo foi gerado em modo simulado.",
    );
  });

  it('in English says "1 time" and calls it "summary"', async () => {
    expect((await client.personal(input("en", 1))).output.paragraph).toBe(
      "You spoke 1 time in this meeting. This summary was generated in simulated mode.",
    );
    expect((await client.personal(input("en", 3))).output.paragraph).toBe(
      "You spoke 3 times in this meeting. This summary was generated in simulated mode.",
    );
  });
});
