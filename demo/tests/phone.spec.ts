import { expect, test, type Page } from "@playwright/test";
import { measure } from "../../tests/e2e/helpers";
import { balloon, banner, openDemo, openReview, openTab, recording, toasts } from "./helpers";

// The demo on a phone. The app's own phone layout is tested in tests/e2e/mobile.spec.ts; here, that it
// also works in the static site, with the demo's banner and language switch.

const menu = (page: Page) => page.getByRole("navigation", { name: "Navegação principal" });
const title = (page: Page) => page.getByRole("heading", { level: 1 }).filter({ visible: true });

/** A phone zooms out to fit a page that is too wide, so the width is compared with the screen's. */
async function expectFits(page: Page) {
  expect(await page.evaluate(() => window.innerWidth)).toBe(page.viewportSize()!.width);
  expect(await measure(page)).toEqual({ overflowing: [], sideScroll: false });
}

/** On a phone, the link field only opens with its button. */
async function sendAssistant(page: Page, slug: string) {
  await page.getByRole("button", { name: "Enviar assistente por link" }).tap();
  await page
    .getByLabel("Enviar assistente para uma reunião agora")
    .fill(`https://teams.microsoft.com/l/meetup-join/19%3ameeting_${slug}%40thread.v2/0`);
  await expectFits(page);
  await page.getByRole("button", { name: "Enviar assistente", exact: true }).tap();
  await expect(toasts(page).first()).toContainText("Assistente enviado");
  await expect(recording(page)).toBeVisible({ timeout: 20_000 });
}

const SCREENS = [
  "pt/agenda",
  "pt/historico?periodo=tudo",
  "pt/tarefas?vista=equipa",
  "pt/gestao",
  "pt/gestao?separador=projetos",
  "pt/gestao?separador=partilha",
  "pt/gestao?separador=assistente",
  "pt/gestao?separador=definicoes",
  "en/calendar",
  "en/history?periodo=tudo",
  "en/tasks?vista=equipa",
  "en/management",
];
for (const path of SCREENS) {
  test(`${path} is not wider than the phone, from 320 to 430 px`, async ({ page }) => {
    await page.goto(path);
    await expect(title(page)).toBeVisible({ timeout: 40_000 });
    for (const width of [320, 390, 430]) {
      await page.setViewportSize({ width, height: 844 });
      await expectFits(page);
    }
  });
}

test("the menu is at the bottom and opens each screen", async ({ page }) => {
  await openDemo(page);
  const box = (await menu(page).boundingBox())!;
  expect(Math.round(box.y + box.height)).toBe(page.viewportSize()!.height);
  for (const name of ["Histórico", "Tarefas", "Gestão", "Agenda"]) {
    await menu(page).getByRole("link", { name }).tap();
    await expect(title(page)).toHaveText(name);
    await expectFits(page);
  }
});

test("the demo banner and the top bar cover nothing, and every button can be tapped", async ({
  page,
}) => {
  await openDemo(page);
  const controls = [
    ...(await page.getByRole("banner").getByRole("button").filter({ visible: true }).all()),
    ...(await banner(page).getByRole("button").filter({ visible: true }).all()),
  ];
  // Bell, PT, EN and start over; three people and the tutorial.
  expect(controls.length).toBeGreaterThanOrEqual(8);
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    for (const control of controls) {
      await expect(control).toBeInViewport({ ratio: 1 });
      await control.tap({ trial: true });
    }
  }
});

test("start over brings the sample data back", async ({ page }) => {
  await openDemo(page);
  await sendAssistant(page, "telemovel");
  await page.getByRole("button", { name: "Recomeçar" }).tap();
  await expect(balloon(page)).toBeVisible({ timeout: 40_000 });
  await page.keyboard.press("Escape");
  // The sample assistant is on screen, so the list has loaded, and the one just sent is gone.
  await expect(page.getByTestId("active-assistant").first()).toBeVisible();
  await expect(recording(page)).toHaveCount(0);
});

test("a meeting is read in one column: summary, decisions and tasks", async ({ page }) => {
  await openDemo(page);
  await openReview(page);
  const summary = page.getByRole("tabpanel", { name: "Resumo" });
  expect((await summary.boundingBox())!.width).toBeGreaterThan(350);
  await expect(page.getByRole("button", { name: /00:05:02/ })).toBeVisible();
  await expect(page.getByRole("region", { name: "Tarefas" })).toBeVisible();
  await expectFits(page);
});

test("the windows and forms fit the screen and close", async ({ page }) => {
  await openDemo(page);
  await openReview(page);
  const dialog = page.getByRole("dialog");
  await page.getByRole("button", { name: "Partilhar", exact: true }).tap();
  await expect(dialog).toBeInViewport({ ratio: 1 });
  await dialog.getByRole("button", { name: "Cancelar" }).tap();
  await expect(dialog).toHaveCount(0);
  await openTab(page, "Gestão");
  await page
    .getByRole("row")
    .filter({ hasText: "Joana Faria" })
    .getByRole("button", { name: /Editar/ })
    .tap();
  await expect(dialog.getByRole("button", { name: "Guardar" })).toBeInViewport({ ratio: 1 });
  await dialog.getByRole("button", { name: "Fechar" }).tap();
  await expect(dialog).toHaveCount(0);
});

test("the guided tour goes through its 12 steps inside a small screen", async ({
  page,
  browserName,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await openDemo(page, "./", { keepTour: true });
  for (let step = 1; step <= 12; step++) {
    await expect(balloon(page)).toContainText(`${step} de 12`);
    await expect(balloon(page)).toBeInViewport({ ratio: 1 });
    const next = balloon(page).getByRole("button", { name: step === 12 ? "Concluir" : "Seguinte" });
    // Driver.js cancels "pointerdown". After that, a tap in Playwright's WebKit gives no click; on an
    // iPhone it should (WebKit bug 195839), which only a real one can confirm.
    if (browserName === "webkit") await next.click();
    else await next.tap();
  }
  await expect(balloon(page)).toHaveCount(0);
});

test("on a phone, what is typed never leaves the page either", async ({ page }) => {
  const problems: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.protocol === "blob:" || url.protocol === "data:") return;
    if (
      url.origin !== "http://localhost:4600" ||
      request.method() !== "GET" ||
      request.url().includes("texto-secreto")
    )
      problems.push(request.url());
  });
  page.on("pageerror", (error) => problems.push(String(error)));
  await openDemo(page);
  await sendAssistant(page, "texto-secreto");
  await openTab(page, "Histórico");
  await page.getByLabel("Pesquisar").fill("texto-secreto");
  await expect(page.getByText(/^Nenhum resultado/)).toBeVisible();
  expect(problems).toEqual([]);
});
