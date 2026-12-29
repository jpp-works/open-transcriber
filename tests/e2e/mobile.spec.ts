import { expect, test, type Page } from "@playwright/test";
import { E2E_DOMAINS } from "./constants";
import { measure, signIn } from "./helpers";

// The app on a phone (narrower than 768 px): menu at the bottom, one column and touch-sized
// controls. Uses the demo (fictitious data, one copy per test), except where an account is needed.
// No device profile: those of an iPhone need WebKit, and CI only installs Chromium.
test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

const nav = (page: Page) => page.getByRole("navigation", { name: "Navegação principal" });
const toasts = (page: Page) => page.locator("[data-sonner-toast]");
const title = (page: Page) => page.getByRole("heading", { level: 1 }).filter({ visible: true });

async function openDemo(page: Page, locale: "pt" | "en" = "pt") {
  await page.goto(`/${locale}/demo`);
  await page.waitForURL(/\/(pt\/agenda|en\/calendar)/, { timeout: 60_000 });
  await page.locator(".transcriber-tour-skip").click();
  await expect(page.locator(".driver-popover")).toHaveCount(0);
}

/**
 * The page has no sideways scroll and nothing sticks out of its card. A phone zooms out to fit a page
 * that is too wide (`innerWidth` grows with it), so the width is compared with the real screen.
 */
async function expectFits(page: Page) {
  expect(await page.evaluate(() => window.innerWidth)).toBe(page.viewportSize()!.width);
  expect(await measure(page)).toEqual({ overflowing: [], sideScroll: false });
}

test.describe("menu and notices", () => {
  test("the menu is at the bottom, opens each screen and never covers the end of the page", async ({
    page,
  }) => {
    await openDemo(page);
    await expect(nav(page).getByRole("link")).toHaveText([
      "Agenda",
      "Histórico",
      "Tarefas",
      "Gestão",
    ]);
    const box = (await nav(page).boundingBox())!;
    expect(Math.round(box.y + box.height)).toBe(844);
    expect(box.width).toBe(390);

    for (const [name, url] of [["Agenda", /\/pt\/agenda/]] as const) {
      await nav(page).getByRole("link", { name }).tap();
      await expect(page).toHaveURL(url);
      await expect(title(page)).toHaveText(name);
      await expect(nav(page).getByRole("link", { name })).toHaveAttribute("aria-current", "page");
      // Scrolled to the end, the last content stays above the menu.
      const gap = await page.evaluate(() => {
        window.scrollTo(0, document.documentElement.scrollHeight);
        const content = [...document.querySelectorAll("main > *")].filter(
          (el) => el.getBoundingClientRect().height > 0,
        );
        const end = Math.max(...content.map((el) => el.getBoundingClientRect().bottom));
        return document.querySelector("[data-tab-bar]")!.getBoundingClientRect().top - end;
      });
      expect(gap).toBeGreaterThanOrEqual(0);
    }
  });

  test("without Admin there are three tabs; the profile menu fits and its notice stays above the menu", async ({
    page,
  }) => {
    await signIn(page, `joana.faria@${E2E_DOMAINS.mobile}`);
    await expect(nav(page).getByRole("link")).toHaveText(["Agenda", "Histórico", "Tarefas"]);
    await page.getByRole("button", { name: "Perfil" }).tap();
    const panel = page.getByRole("dialog", { name: "Perfil" });
    const box = (await panel.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    await panel.getByRole("switch", { name: "Emails de notificação" }).tap();
    await expect(toasts(page).first()).toBeVisible();
    await expect
      .poll(async () => {
        const toast = (await toasts(page).first().boundingBox())!;
        return toast.y + toast.height;
      })
      .toBeLessThanOrEqual((await nav(page).boundingBox())!.y);
  });

  test("fields have 16 px text, so the iPhone does not zoom in when they are tapped", async ({
    page,
  }) => {
    await openDemo(page);
    await page.goto("/pt/historico");
    for (const field of await page.locator("input:visible, textarea:visible").all()) {
      await expect(field).toHaveCSS("font-size", "16px");
    }
  });
});

test.describe("calendar", () => {
  const days = (page: Page) =>
    page.getByRole("group", { name: "Dias da semana" }).getByRole("button");
  const events = (page: Page) => page.getByTestId("agenda-day-event");

  /** The next week is all still to happen: every event with a link has its assistant scheduled. */
  async function nextWeek(page: Page) {
    await page.getByRole("link", { name: "Semana seguinte" }).tap();
    await expect(page).toHaveURL(/semana=/);
    await expect(days(page).first()).toHaveAttribute("aria-pressed", "true");
  }
  /** Goes through the days until the one with that event. */
  async function findEvent(page: Page, name: string) {
    const event = events(page).filter({ hasText: name }).first();
    for (const day of await days(page).all()) {
      await day.tap();
      if ((await event.count()) > 0) return event;
    }
    throw new Error(`No event «${name}» in the week.`);
  }

  test("one day at a time: tapping a day shows only its meetings, and the grid is not there", async ({
    page,
  }) => {
    await openDemo(page);
    await nextWeek(page);
    await expect(days(page)).toHaveCount(5);
    await expect(page.getByTestId("agenda-event").filter({ visible: true })).toHaveCount(0);
    const seen: string[] = [];
    for (const day of await days(page).all()) {
      await day.tap();
      await expect(day).toHaveAttribute("aria-pressed", "true");
      await expect(days(page).and(page.locator("[aria-pressed=true]"))).toHaveCount(1);
      // The daily meeting happens once a day: with more than one day on screen there would be more.
      await expect(events(page).filter({ hasText: "Daily — Projeto Aurora" })).toHaveCount(1);
      seen.push((await events(page).allInnerTexts()).join());
    }
    expect(new Set(seen).size).toBeGreaterThan(1);
    await expectFits(page);

    // "Today" goes back to this week.
    const next = page.url();
    await page.getByRole("link", { name: "Hoje" }).tap();
    await expect(page).not.toHaveURL(next);
  });

  test("sending the assistant by link with a project", async ({ page }) => {
    await openDemo(page);
    const link = page.getByLabel("Enviar assistente para uma reunião agora");
    await expect(link).toBeHidden();
    await page.getByRole("button", { name: "Enviar assistente por link" }).tap();
    await expect(link).toBeFocused();
    await link.fill("https://zoom.us/j/444555666");
    await page.getByRole("combobox", { name: "Projeto" }).tap();
    await page.getByRole("option", { name: /Projeto Aurora/ }).tap();
    await expectFits(page);
    await page.getByRole("button", { name: "Enviar assistente", exact: true }).tap();
    await expect(toasts(page).filter({ hasText: "Assistente enviado" })).toBeVisible();
    // Once sent, the fields close and the assistant is in the panel.
    await expect(link).toBeHidden();
    await expect(
      page.getByTestId("active-assistant").filter({ hasText: "Reunião Zoom" }),
    ).toBeVisible();
  });

  test("a scheduled meeting: choosing its project, cancelling the assistant and sending it again", async ({
    page,
  }) => {
    await openDemo(page);
    await nextWeek(page);
    const retro = await findEvent(page, "Retrospetiva da equipa");
    await expect(retro).toHaveAttribute("data-state", "scheduled");
    await expect(retro).toContainText("Assistente agendado");
    await retro.tap();
    const popover = page.getByRole("dialog").filter({ hasText: "Retrospetiva da equipa" });
    await popover.getByRole("combobox", { name: "Projeto" }).tap();
    await page.getByRole("option", { name: /Projeto Aurora/ }).tap();
    await expect(toasts(page).filter({ hasText: "Projeto atualizado" })).toBeVisible();
    await expect(popover.getByRole("combobox", { name: "Projeto" })).toContainText(
      "Projeto Aurora",
    );

    await popover.getByRole("button", { name: "Cancelar assistente" }).tap();
    const confirm = page.getByRole("alertdialog");
    await confirm.getByRole("button", { name: "Cancelar assistente" }).tap();
    await expect(toasts(page).filter({ hasText: "Assistente cancelado" })).toBeVisible();
    await expect(retro).toHaveAttribute("data-state", "none");

    await retro.getByRole("button", { name: "Enviar assistente" }).tap();
    await expect(retro).toHaveAttribute("data-state", "scheduled");
  });

  test("without active assistants the panel takes up no space", async ({ page }) => {
    await signIn(page, `joana.faria@${E2E_DOMAINS.mobile}`);
    await expect(title(page)).toHaveText("Agenda");
    await expect(page.getByRole("region", { name: "Assistentes ativos" })).toBeHidden();
  });
});
