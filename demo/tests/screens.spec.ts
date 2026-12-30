import { expect, test } from "@playwright/test";
import { balloon, banner, openDemo, openReview, openTab, toasts, viewAs } from "./helpers";

// The app's screens without a server: people, languages, addresses and the guided tour.

test("opens as admin, with sample data, on Thursday 3 December 2026", async ({ page }) => {
  await openDemo(page);
  await expect(page).toHaveURL(/\/open-transcriber\/pt\/agenda$/);
  await expect(banner(page)).toContainText("Dados de exemplo.");
  await expect(page.getByText("30 nov – 4 dez 2026")).toBeVisible();
  await openTab(page, "Histórico");
  await expect(page.getByText("Hoje · qui, 3 dez")).toBeVisible();
  await openTab(page, "Gestão");
  for (const [tab, text] of [
    ["Projetos", "Projeto Aurora"],
    ["Partilha automática", "Nova regra"],
    ["Assistente e integrações", "Nome do assistente"],
    ["Definições", "Nome da empresa"],
    ["Utilizadores", "Marta Silva"],
  ] as const) {
    await page.getByRole("link", { name: tab, exact: true }).click();
    await expect(page.getByRole("main").getByText(text).first()).toBeVisible();
  }
});

test("view as switches person and permissions, and the tour does not open again", async ({
  page,
}) => {
  await openDemo(page);
  await openTab(page, "Gestão");
  await viewAs(page, "Utilizador");
  await expect(page.getByRole("link", { name: "Gestão" })).toHaveCount(0);
  await page.waitForTimeout(1500);
  await expect(balloon(page)).toHaveCount(0);
  // An address the person may not open goes to their start.
  await page.evaluate(() => {
    history.pushState(null, "", "/open-transcriber/pt/gestao");
    dispatchEvent(new PopStateEvent("popstate"));
  });
  await expect(page).toHaveURL(/\/pt\/agenda$/);
  await viewAs(page, "Project manager");
  await viewAs(page, "Admin");
  await openTab(page, "Gestão");
});

test("start over brings the sample data back", async ({ page }) => {
  await openDemo(page);
  await openTab(page, "Gestão");
  await page.getByRole("link", { name: "Definições" }).click();
  await page.getByLabel("Nome da empresa").fill("Outra Empresa");
  await page
    .getByRole("button", { name: /^Guardar/ })
    .first()
    .click();
  await expect(toasts(page).first()).toBeVisible();
  await page.getByRole("link", { name: "Utilizadores" }).click();
  await page.getByRole("link", { name: "Definições" }).click();
  await expect(page.getByLabel("Nome da empresa")).toHaveValue("Outra Empresa");
  await banner(page).getByRole("button", { name: "Recomeçar" }).click();
  await expect(balloon(page)).toBeVisible({ timeout: 40_000 });
  await page.keyboard.press("Escape");
  await openTab(page, "Gestão");
  await page.getByRole("link", { name: "Definições" }).click();
  await expect(page.getByLabel("Nome da empresa")).toHaveValue("Empresa Exemplo, Lda.");
});

test("switches to English on the same screen, address included", async ({ page }) => {
  await openDemo(page);
  await openReview(page);
  await page.getByRole("button", { name: "EN", exact: true }).click();
  await expect(page).toHaveURL(/\/open-transcriber\/en\/meetings\//);
  await expect(
    page.getByRole("navigation").getByRole("link", { name: "History" }).first(),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Start over" })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", /^en/);
  await expect(page.getByRole("button", { name: "Export" })).toBeVisible();
});

test.describe("browser in English", () => {
  test.use({ locale: "en-GB" });
  test("opens in English", async ({ page }) => {
    await openDemo(page);
    await expect(page).toHaveURL(/\/en\/calendar$/);
  });
});

for (const [path, title] of [
  ["pt/historico", "Histórico"],
  ["en/history", "History"],
  ["en/tarefas", "Tasks"],
] as const) {
  test(`the address /${path} opens that screen, and the tour does not take over`, async ({
    page,
  }) => {
    await page.goto(path);
    const heading = page.getByRole("heading", { level: 1, name: title });
    await expect(heading).toBeVisible({ timeout: 40_000 });
    await page.waitForTimeout(1500);
    await expect(balloon(page)).toHaveCount(0);
    await expect(heading).toBeVisible();
  });
}

for (const path of ["pt/demo", "pt/entrar"]) {
  test(`the address /${path} opens the start`, async ({ page }) => {
    await openDemo(page, path);
    await expect(page.getByRole("heading", { level: 1, name: "Agenda" })).toBeVisible();
  });
}

test("an address that does not exist says so and goes back to the start", async ({ page }) => {
  await page.goto("pt/nada");
  await expect(page.getByText("Esta página não existe.")).toBeVisible({ timeout: 40_000 });
  await page.keyboard.press("Escape");
  await page.getByRole("link", { name: "Voltar ao início" }).click();
  await expect(page).toHaveURL(/\/pt\/agenda$/);
});

test("the guided tour goes through the 12 steps and ends on view as", async ({ page }) => {
  await openDemo(page, "./", { keepTour: true });
  const steps: [string, RegExp][] = [
    ["Enviar o assistente", /\/pt\/agenda$/],
    ["Assistentes ativos", /\/pt\/agenda$/],
    ["A tua semana", /\/pt\/agenda$/],
    ["Resumo e versões", /\/pt\/reunioes\//],
    ["Decisões", /\/pt\/reunioes\//],
    ["Para mim", /\/pt\/reunioes\//],
    ["Partilhar e exportar", /\/pt\/reunioes\//],
    ["Pesquisar no histórico", /\/pt\/historico$/],
    ["Quadro de tarefas", /\/pt\/tarefas$/],
    ["Notificações", /\/pt\/tarefas$/],
    ["Gestão", /\/pt\/gestao$/],
    ["Ver como", /\/pt\/gestao$/],
  ];
  for (const [index, [title, url]] of steps.entries()) {
    await expect(balloon(page).locator(".driver-popover-title")).toHaveText(title);
    await expect(page).toHaveURL(url);
    const last = index === steps.length - 1;
    await balloon(page)
      .getByRole("button", { name: last ? "Concluir" : "Seguinte" })
      .click();
  }
  await expect(balloon(page)).toHaveCount(0);
});
