import { describe, expect, it } from "vitest";
import pt from "@/messages/pt.json";
import en from "@/messages/en.json";
import { tourSteps } from "./tutorial-steps";

// One route per profile (the admin also sees Admin); in the demo the last step is "View as";
// without a ready meeting, the meeting steps highlight History.

const keys = (...args: Parameters<typeof tourSteps>) => tourSteps(...args).map((s) => s.key);

describe("guided tour steps", () => {
  it("admin: 12 steps, with Admin and the profile", () => {
    expect(keys("ADMIN", { demo: false, hasMeeting: true })).toEqual([
      "agenda-send",
      "agenda-active",
      "agenda-grid",
      "meeting-summary",
      "meeting-decisions",
      "meeting-personal",
      "meeting-share",
      "history-search",
      "tasks-board",
      "bell",
      "management",
      "profile",
    ]);
  });

  it("user and PM: the same without Admin", () => {
    for (const role of ["USER", "PM"] as const) {
      const steps = keys(role, { demo: false, hasMeeting: true });
      expect(steps).toHaveLength(11);
      expect(steps).not.toContain("management");
    }
  });

  it("in the demo it ends on View as, on the same screen as the previous step", () => {
    const steps = tourSteps("ADMIN", { demo: true, hasMeeting: true });
    expect(steps.at(-1)).toMatchObject({ key: "view-as", path: "/management" });
    expect(steps.map((s) => s.key)).not.toContain("profile");
    expect(tourSteps("USER", { demo: true, hasMeeting: true }).at(-1)).toMatchObject({
      key: "view-as",
      path: "/tasks",
    });
  });

  it("without a meeting, the meeting steps stay on History, without skipping", () => {
    const steps = tourSteps("USER", { demo: false, hasMeeting: false });
    expect(steps).toHaveLength(11);
    const meeting = steps.filter((s) => s.key.startsWith("meeting-"));
    expect(meeting).toHaveLength(4);
    for (const step of meeting) {
      expect(step).toMatchObject({ path: "/history", selector: '[data-tour="nav-history"]' });
    }
  });

  it("every step has a title and text in PT and EN", () => {
    for (const messages of [pt, en]) {
      for (const key of Object.keys(pt.Tutorial.steps)) {
        const step = messages.Tutorial.steps[key as keyof typeof pt.Tutorial.steps];
        expect(step.title.length).toBeGreaterThan(0);
        expect(step.description.length).toBeGreaterThan(0);
      }
    }
  });
});
