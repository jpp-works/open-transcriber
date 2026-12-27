import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";
import en from "./en.json";
import pt from "./pt.json";

function keys(obj: object, prefix = ""): string[] {
  return Object.entries(obj).flatMap(([key, value]) =>
    typeof value === "object" && value !== null
      ? keys(value, `${prefix}${key}.`)
      : [`${prefix}${key}`],
  );
}

describe("translations", () => {
  it("pt.json and en.json have exactly the same keys", () => {
    expect(keys(en).sort()).toEqual(keys(pt).sort());
  });

  it("no text is empty", () => {
    const empty = [pt, en].flatMap((messages) =>
      keys(messages).filter((path) => {
        const value = path
          .split(".")
          .reduce<unknown>((o, k) => (o as Record<string, unknown>)[k], messages);
        return typeof value !== "string" || value.trim() === "";
      }),
    );
    expect(empty).toEqual([]);
  });
});

describe("quotes", () => {
  it('the "For me" quotes use «…» in Portuguese and “…” in English', () => {
    const tPt = createTranslator({ locale: "pt", messages: pt });
    const tEn = createTranslator({ locale: "en", messages: en });
    expect(tPt("Meeting.personal.quote", { text: "Envio amanhã." })).toBe("«Envio amanhã.»");
    expect(tEn("Meeting.personal.quote", { text: "I'll send it tomorrow." })).toBe(
      "“I'll send it tomorrow.”",
    );
  });
});

describe("plurals in Portuguese", () => {
  // Intl's "pt" treats zero as singular ("0 participante"); in pt-PT it is plural. Every message
  // with a plural has the =0 case.
  const t = createTranslator({ locale: "pt", messages: pt });

  it("zero takes the plural and one the singular", () => {
    expect(t("Meeting.recorded", { minutes: 0 })).toBe("0 min gravados");
    expect(t("Meeting.recorded", { minutes: 1 })).toBe("1 min gravado");
    expect(t("Meeting.recorded", { minutes: 45 })).toBe("45 min gravados");
    expect(t("Meeting.participantsCount", { count: 0 })).toBe("0 participantes");
    expect(t("Meeting.participantsCount", { count: 1 })).toBe("1 participante");
    expect(t("Emails.notifications.preview", { count: 0 })).toBe("0 notificações por ler");
    expect(t("SummaryChanges.decisionsChanged", { count: 1 })).toBe("alterou 1 decisão");
  });

  it('with nobody\'s calendar connected, says "Ligado · 0 pessoas"', () => {
    expect(t("Management.assistant.calendars.connected", { count: 0 })).toBe("Ligado · 0 pessoas");
    expect(t("Management.assistant.calendars.connected", { count: 1 })).toBe("Ligado · 1 pessoa");
    expect(t("Management.assistant.calendars.connected", { count: 3 })).toBe("Ligado · 3 pessoas");
  });

  it("no plural is missing the zero case", () => {
    const missing = keys(pt).filter((path) => {
      const value = path
        .split(".")
        .reduce<unknown>((o, k) => (o as Record<string, unknown>)[k], pt) as string;
      // Every plural in the message, not just the first.
      return /plural, (?!=0)/.test(value);
    });
    expect(missing).toEqual([]);
  });
});
