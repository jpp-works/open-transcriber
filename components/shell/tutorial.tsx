"use client";

import { useCallback, useEffect, useMemo, useRef } from "react";
import { driver, type Driver } from "driver.js";
import "driver.js/dist/driver.css";
import { useTranslations } from "next-intl";
import { usePathname, useRouter } from "@/i18n/navigation";
import { markTutorialSeenAction } from "@/server/actions/profile";
import { MEETING_PATH, tourSteps, type TourRole, type TourStep } from "./tutorial-steps";

// Guided tour (Driver.js): one route per profile that changes screen by itself and continues where
// it was. Opens by itself on each person's first access and on entering the demo; replayed with
// "View tutorial". A step with no element on screen (nor its fallback) is skipped.

const START_EVENT = "transcriber:tutorial";
const STOP_EVENT = "transcriber:tutorial-stop";
const GOTO_EVENT = "transcriber:tutorial-goto";
/** Current step, to continue after a screen change. */
const STEP_KEY = "transcriber:tutorial-step";
/**
 * Seen or skipped in this tab: does not open by itself again even if the page changes before the
 * server saves (navigation may cancel the request).
 */
const SEEN_KEY = "transcriber:tutorial-seen";

/** "View tutorial" (profile menu and demo banner). */
export function startTutorial() {
  window.dispatchEvent(new Event(START_EVENT));
}

/** Closes the tour without marking it as seen (switching role or exiting the demo). */
export function stopTutorial() {
  window.dispatchEvent(new Event(STOP_EVENT));
}

function readStep(): number | null {
  try {
    const value = sessionStorage.getItem(STEP_KEY);
    return value === null ? null : Number(value);
  } catch {
    return null;
  }
}

function seenHere(userId: string): boolean {
  try {
    return sessionStorage.getItem(SEEN_KEY) === userId;
  } catch {
    return false;
  }
}

function markSeenHere(userId: string) {
  try {
    sessionStorage.setItem(SEEN_KEY, userId);
  } catch {
    // No storage: only what the server stores remains.
  }
}

function writeStep(index: number | null) {
  try {
    if (index === null) sessionStorage.removeItem(STEP_KEY);
    else sessionStorage.setItem(STEP_KEY, String(index));
  } catch {
    // No storage: the tour does not continue on another screen, but does not fail.
  }
}

const visible = (selector: string) =>
  [...document.querySelectorAll(selector)].find((el) => (el as HTMLElement).offsetParent !== null);

const onPhone = () => window.matchMedia("(width < 48rem)").matches;

/**
 * Waits for the element to appear: up to 1.5 s with the screen ready and, while there are
 * skeletons (screen still loading), up to 10 s. On a screen just opened it always waits up to 10
 * s: part of the content arrives later, without a skeleton (the meeting), and the first step of
 * each screen always exists.
 */
async function findElement(selector: string, arriving: boolean): Promise<Element | null> {
  const start = performance.now();
  for (;;) {
    const found = visible(selector);
    if (found) return found;
    const waited = performance.now() - start;
    const loading = visible('[data-slot="skeleton"]') !== undefined;
    if (waited >= (loading || arriving ? 10_000 : 1500)) return null;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

export function Tutorial({
  userId,
  role,
  demo,
  meetingId,
  autoStart,
}: {
  /** Who is watching (the seen mark in this tab is per person). */
  userId: string;
  role: TourRole;
  demo: boolean;
  /** The meeting for the meeting steps (null: History is highlighted). */
  meetingId: string | null;
  autoStart: boolean;
}) {
  const t = useTranslations("Tutorial");
  const pathname = usePathname();
  const router = useRouter();
  const steps = useMemo(
    () => tourSteps(role, { demo, hasMeeting: meetingId !== null }),
    [role, demo, meetingId],
  );
  const active = useRef<Driver | null>(null);
  const started = useRef(false);

  /** Swaps the visible step; the previous one leaves without counting as "Skip". */
  const replace = useCallback((next: Driver | null) => {
    const previous = active.current;
    active.current = next;
    previous?.destroy();
  }, []);

  const finish = useCallback(() => {
    writeStep(null);
    markSeenHere(userId);
    replace(null);
    void markTutorialSeenAction().catch(() => {});
  }, [replace, userId]);

  const navigate = useCallback(
    (step: TourStep) => {
      if (step.path === MEETING_PATH) {
        if (meetingId) router.push({ pathname: MEETING_PATH, params: { id: meetingId } });
      } else {
        router.push(step.path);
      }
    },
    [router, meetingId],
  );

  /**
   * Shows step `index`; with no element on screen (nor the step's fallback), skips in the
   * direction of travel.
   */
  const show = useCallback(
    async (index: number, direction: 1 | -1, arriving = false) => {
      let target = Math.max(0, index);
      let element: Element | null = null;
      while (!element) {
        if (target >= steps.length) return finish();
        const step = steps[target]!;
        writeStep(target);
        if (step.path !== pathname) {
          // Changes screen; the effect below continues when the new screen opens.
          replace(null);
          navigate(step);
          return;
        }
        // On a phone the assistants panel is hidden while empty: no point in waiting for it.
        const empty = step.key === "agenda-active" && onPhone() && !visible(step.selector);
        element =
          (empty && step.fallback ? visible(step.fallback) : null) ??
          (await findElement(step.selector, arriving && target === index)) ??
          (step.fallback ? (visible(step.fallback) ?? null) : null);
        if (readStep() !== target) return; // skipped or moved to another step meanwhile
        if (!element) target = Math.max(0, target + direction);
        if (!element && target === 0 && direction === -1) direction = 1;
      }
      const at = target;
      const step = steps[at]!;
      const go = (next: number, dir: 1 | -1) =>
        window.dispatchEvent(new CustomEvent(GOTO_EVENT, { detail: { index: next, dir } }));

      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const overlay = getComputedStyle(document.documentElement).getPropertyValue("--overlay");
      // On a phone, tasks are not dragged, and with no assistants yet it is the button that is
      // highlighted, not their panel.
      const description =
        onPhone() &&
        (step.key === "tasks-board" ||
          (step.key === "agenda-active" && !element.matches(step.selector)))
          ? t(`phone.${step.key}`)
          : t(`steps.${step.key}.description`);
      const isLast = at === steps.length - 1;
      const tour = driver({
        animate: !reduce,
        smoothScroll: !reduce,
        overlayColor: overlay.trim() || "rgb(15 20 32 / 0.4)",
        overlayOpacity: 1,
        stagePadding: 6,
        stageRadius: 8,
        popoverClass: "transcriber-tour",
        allowClose: true,
        showProgress: true,
        showButtons: ["previous", "next"],
        // Each balloon is a single-step Driver.js: the "next" button is the finish one.
        nextBtnText: isLast ? t("done") : t("next"),
        doneBtnText: isLast ? t("done") : t("next"),
        prevBtnText: t("previous"),
        onPopoverRender: (popover) => {
          popover.progress.innerText = t("progress", { current: at + 1, total: steps.length });
          // In a single-step Driver.js "previous" comes disabled: only the first step should be.
          popover.previousButton.disabled = at === 0;
          popover.previousButton.classList.toggle("driver-popover-btn-disabled", at === 0);
          const skip = document.createElement("button");
          skip.type = "button";
          skip.className = "transcriber-tour-skip";
          skip.innerText = t("skip");
          skip.addEventListener("click", finish);
          popover.footer.prepend(skip);
          // Driver.js puts focus on the first button ("Skip"); Enter should move forward.
          setTimeout(() => popover.nextButton.focus(), 0);
        },
        onNextClick: () => go(at + 1, 1),
        onPrevClick: () => go(at - 1, -1),
        // Esc or clicking outside closes it, like "Skip".
        onDestroyStarted: () => {
          if (active.current === tour) finish();
          else tour.destroy();
        },
        steps: [
          {
            element,
            popover: {
              title: t(`steps.${step.key}.title`),
              description,
              side: step.side,
            },
          },
        ],
      });
      replace(tour);
      tour.drive();
    },
    [steps, pathname, navigate, t, finish, replace],
  );

  // "Next" and "Previous" (from the Driver.js balloon).
  useEffect(() => {
    const onGo = (event: Event) => {
      const { index, dir } = (event as CustomEvent<{ index: number; dir: 1 | -1 }>).detail;
      void show(index, dir);
    };
    window.addEventListener(GOTO_EVENT, onGo);
    return () => window.removeEventListener(GOTO_EVENT, onGo);
  }, [show]);

  // Continues after a screen change. Only when the screen changes: if it ran on every new `show`
  // (the screen redraws, e.g. on a data refresh), it would show the stored step again on top of a
  // "Next" in progress.
  const showRef = useRef(show);
  useEffect(() => {
    showRef.current = show;
  }, [show]);
  useEffect(() => {
    const index = readStep();
    if (index !== null && steps[index]?.path === pathname) void showRef.current(index, 1, true);
  }, [pathname, steps]);

  // First access, "View tutorial" and closing without marking as seen.
  useEffect(() => {
    const start = () => void show(0, 1, true);
    const stop = () => {
      writeStep(null);
      replace(null);
    };
    window.addEventListener(START_EVENT, start);
    window.addEventListener(STOP_EVENT, stop);
    if (autoStart && !started.current && readStep() === null && !seenHere(userId)) {
      started.current = true;
      start();
    }
    return () => {
      window.removeEventListener(START_EVENT, start);
      window.removeEventListener(STOP_EVENT, stop);
    };
  }, [autoStart, show, replace, userId]);

  useEffect(() => () => active.current?.destroy(), []);

  return null;
}
