import { describe, expect, it } from "vitest";
import { nextLastScreen, originScreen, originScreenFromUrl, sameScreen } from "./last-screen";

describe("screen a meeting was opened from", () => {
  it("remembers History with the search and filters", () => {
    expect(originScreen("/history", "q=or%C3%A7amento&periodo=tudo")).toEqual({
      pathname: "/history",
      query: { q: "orçamento", periodo: "tudo" },
    });
  });

  it("remembers the Calendar with the week", () => {
    expect(originScreen("/calendar", "semana=2026-11-09")).toEqual({
      pathname: "/calendar",
      query: { semana: "2026-11-09" },
    });
  });

  it("a meeting does not count as an origin screen", () => {
    expect(originScreen("/meetings/abc", "")).toBeNull();
  });

  it("a URL outside the app (e.g. developer, sign-in) does not count as an origin screen", () => {
    expect(originScreen("/developer", "")).toBeNull();
    expect(originScreen("/sign-in", "")).toBeNull();
  });
});

describe("what stays remembered when the URL changes", () => {
  const history = { pathname: "/history" as const, query: { q: "formacao" } };

  it("inside a meeting, also when switching language, keeps the origin screen", () => {
    expect(nextLastScreen(history, "/meetings/abc", "")).toBe(history);
  });

  it("on another origin screen, that one takes over", () => {
    expect(nextLastScreen(history, "/tasks", "")).toEqual({ pathname: "/tasks", query: {} });
  });

  it("on leaving the app (sign-out, sign-in screen), forgets the screen and the search", () => {
    expect(nextLastScreen(history, "/sign-in", "")).toBeNull();
    expect(nextLastScreen(history, "/developer", "")).toBeNull();
  });
});

describe("origin screen from the browser URL (at the moment of the click)", () => {
  it("recognises History in English, with the filters", () => {
    expect(originScreenFromUrl("/en/history", "?periodo=tudo")).toEqual({
      pathname: "/history",
      query: { periodo: "tudo" },
    });
  });

  it("recognises the Calendar in Portuguese", () => {
    expect(originScreenFromUrl("/pt/agenda", "")).toEqual({ pathname: "/calendar", query: {} });
  });

  it("a meeting, the sign-in screen or a path in the wrong language do not count", () => {
    expect(originScreenFromUrl("/en/meetings/abc", "")).toBeNull();
    expect(originScreenFromUrl("/pt/entrar", "")).toBeNull();
    expect(originScreenFromUrl("/en/agenda", "")).toBeNull();
  });
});

describe("same screen (a click without changing screen redraws nothing)", () => {
  it("the same screen with the same filters is equal; other filters or another screen are not", () => {
    const a = { pathname: "/history" as const, query: { q: "x", periodo: "tudo" } };
    expect(sameScreen(a, { pathname: "/history", query: { q: "x", periodo: "tudo" } })).toBe(true);
    expect(sameScreen(a, { pathname: "/history", query: { q: "y", periodo: "tudo" } })).toBe(false);
    expect(sameScreen(a, { pathname: "/tasks", query: {} })).toBe(false);
    expect(sameScreen(a, null)).toBe(false);
    expect(sameScreen(null, null)).toBe(true);
  });
});
