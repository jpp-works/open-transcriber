import { expect, test, type Locator, type Page } from "@playwright/test";

// App style: zone label above the title, title at 32/38 and 800, active tab in a blue pill, pill
// buttons, 18 px cards with a shadow and 4 px checkboxes. Uses the demo (fictitious data, one copy
// per test, no account).

const BLUE_TINT = "rgb(220, 228, 245)";
const PRIMARY = "rgb(24, 44, 84)";

async function openDemo(page: Page) {
  await page.goto("/pt/demo");
  await page.waitForURL(/\/pt\/agenda/, { timeout: 60_000 });
  const skip = page.locator(".driver-popover").getByRole("button", { name: "Saltar" });
  await skip.click();
  await expect(page.locator(".driver-popover")).toHaveCount(0);
}

// Visible: Next keeps the previous screen hidden in the page.
const kicker = (page: Page) => page.locator("[data-zone]:visible");

/** Pill: the radius reaches half the height (rounded-full computes to a huge number). */
async function expectPill(locator: Locator) {
  await expect
    .poll(() =>
      locator.evaluate((el) => {
        const s = getComputedStyle(el);
        return parseFloat(s.borderTopLeftRadius) >= el.getBoundingClientRect().height / 2;
      }),
    )
    .toBe(true);
}

async function expectZone(page: Page, text: string, background: string, color: string) {
  await expect(kicker(page)).toHaveText(text);
  await expect(kicker(page)).toHaveCSS("text-transform", "uppercase");
  await expect(kicker(page)).toHaveCSS("font-size", "11px");
  await expect(kicker(page)).toHaveCSS("font-weight", "700");
  await expect(kicker(page)).toHaveCSS("letter-spacing", "1.1px");
  await expect(kicker(page)).toHaveCSS("background-color", background);
  await expect(kicker(page)).toHaveCSS("color", color);
  await expectPill(kicker(page));
  const title = page.getByRole("heading", { level: 1 });
  await expect(title).toHaveCSS("font-size", "32px");
  await expect(title).toHaveCSS("line-height", "38px");
  await expect(title).toHaveCSS("font-weight", "800");
  await expect(title).toHaveCSS("letter-spacing", "-0.8px");
}

test("each screen has its zone label, in the right colour, and the title at 32 px and 800", async ({
  page,
}) => {
  await openDemo(page);
  await expectZone(page, "Agenda", BLUE_TINT, PRIMARY);

  await page.goto("/pt/historico");
  await expectZone(page, "Histórico", BLUE_TINT, PRIMARY);

  await page.goto("/pt/tarefas");
  await expectZone(page, "Tarefas", "rgb(221, 239, 227)", "rgb(36, 98, 64)");

  await page.goto("/pt/gestao");
  await expectZone(page, "Gestão", "rgb(233, 233, 228)", "rgb(92, 98, 110)");

  await page.goto("/pt/historico");
  await page.getByTestId("history-meeting").first().click();
  await page.waitForURL(/\/pt\/reunioes\//);
  await expectZone(page, "Reunião", "rgb(246, 231, 200)", "rgb(143, 92, 0)");
});

test("the zone label is not read twice by screen readers", async ({ page }) => {
  await openDemo(page);
  await expect(kicker(page)).toHaveAttribute("aria-hidden", "true");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Agenda");
});

test("in English, the labels use the tab names (Calendar, History, Tasks, Admin) and Meeting", async ({
  page,
}) => {
  await openDemo(page);
  for (const [path, text] of [
    ["/en/agenda", "Calendar"],
    ["/en/historico", "History"],
    ["/en/tarefas", "Tasks"],
    ["/en/gestao", "Admin"],
  ] as const) {
    await page.goto(path);
    await expect(kicker(page)).toHaveText(text);
  }
  await page.goto("/en/historico");
  await page.getByTestId("history-meeting").first().click();
  await page.waitForURL(/\/en\/meetings\//);
  await expect(kicker(page)).toHaveText("Meeting");
});

test("active tab in a blue pill at 700; pill buttons, the primary one with a shadow", async ({
  page,
}) => {
  await openDemo(page);
  const nav = page.getByRole("navigation", { name: "Navegação principal" });
  const agenda = nav.getByRole("link", { name: "Agenda" });
  await expect(agenda).toHaveCSS("background-color", BLUE_TINT);
  await expect(agenda).toHaveCSS("color", PRIMARY);
  await expect(agenda).toHaveCSS("font-weight", "700");
  await expectPill(agenda);
  await expect(agenda).toHaveCSS("height", "36px");
  const other = nav.getByRole("link", { name: "Histórico" });
  await expect(other).toHaveCSS("font-weight", "500");
  await expect(other).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");

  const send = page.getByRole("button", { name: "Enviar assistente" });
  await expectPill(send);
  await expect(send).toHaveCSS("font-weight", "600");
  await expect(send).toHaveCSS("padding-left", "20px");
  await expect(send).toHaveCSS("box-shadow", /rgba\(24, 44, 84, 0\.6\) 0px 12px 24px -12px/);
  await expectPill(page.getByRole("link", { name: "Hoje" }));
});

/**
 * The day (YYYY-MM-DD) of the demo's last "Entrevista com cliente": the most recent Thursday on
 * which it has already ended (14:00 and 52 minutes; prisma/seed/demo-content.ts).
 */
function lastInterviewDay(now = new Date()) {
  const ended = new Date(now.getTime() - (14 * 60 + 52) * 60_000);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Lisbon" }).format(ended);
  const day = new Date(`${today}T12:00:00Z`);
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 3) % 7));
  return day.toISOString().slice(0, 10);
}

test("18 px cards with a soft shadow, 10 px Calendar blocks and 4 px checkboxes", async ({
  page,
}) => {
  await openDemo(page);
  const grid = page.locator('[data-tour="agenda-grid"]');
  await expect(grid).toHaveCSS("border-radius", "18px");
  await expect(grid).toHaveCSS("box-shadow", /rgba\(24, 44, 84, 0\.45\) 0px 24px 48px -34px/);
  // It is only in today's week from Thursday afternoon to Sunday; before that, it is in the
  // previous one.
  await page.goto(`/pt/agenda?semana=${lastInterviewDay()}`);
  const block = grid
    .getByTestId("agenda-event")
    .filter({ hasText: "Entrevista com cliente" })
    .first();
  await expect(block).toHaveCSS("border-radius", "10px");

  await page.goto("/pt/historico");
  // By name: the most recent one changes with the day and may be one that failed, without tasks or
  // summary.
  await page
    .getByTestId("history-meeting")
    .filter({ hasText: "Entrevista com cliente" })
    .first()
    .click();
  await page.waitForURL(/\/pt\/reunioes\//);
  await expect(page.getByRole("checkbox").first()).toHaveCSS("border-radius", "4px");
  // status-tint (#E4EAF7): the decision number in the summary.
  await expect(page.locator("main span.bg-status-tint").first()).toHaveCSS(
    "background-color",
    "rgb(228, 234, 247)",
  );
});

test("landing page: the TAREFAS label in dark green #246240 (6:1) over light green", async ({
  page,
}) => {
  await page.goto("/pt");
  const tag = page.getByText("TAREFAS", { exact: true });
  await expect(tag).toHaveCSS("color", "rgb(36, 98, 64)");
  await expect(tag).toHaveCSS("background-color", "rgb(221, 239, 227)");
});
