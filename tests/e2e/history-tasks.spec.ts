import { execSync } from "node:child_process";
import { expect, test, type Page } from "@playwright/test";
import { E2E_DOMAINS } from "./constants";
import { signIn } from "./helpers";

// History (list, filters, exact word search) and the Task board, with the simulated Recall.ai and
// Claude. In series: the first test records a meeting.
test.describe.configure({ mode: "serial" });
test.use({ viewport: { width: 1440, height: 1200 } });

const at = (name: string) => `${name}@${E2E_DOMAINS.history}`;
const toasts = (page: Page) => page.locator("[data-sonner-toast]");

test("history: the recorded meeting appears; the search finds the word and opens the transcript at that point", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await signIn(page, at("joana.faria"));
  await page
    .getByLabel("Enviar assistente para uma reunião agora")
    .fill("https://teams.microsoft.com/l/meetup-join/19%3ameeting_historico%40thread.v2/0");
  await page.getByRole("button", { name: "Enviar assistente" }).click();
  await expect(toasts(page).first()).toContainText("Assistente enviado");

  await page.getByRole("link", { name: "Histórico" }).click();
  await expect(page.getByRole("heading", { name: "Histórico" })).toBeVisible();
  await expect(page.getByText("Todas as reuniões gravadas pelo assistente.")).toBeVisible();
  // Records for 12 s and becomes ready (simulated summary).
  await expect(async () => {
    await page.reload();
    await expect(
      page.getByTestId("history-meeting").filter({ hasText: "Revisão de proposta" }),
    ).toContainText("Pronto", { timeout: 1000 });
  }).toPass({ timeout: 60_000 });
  const row = page.getByTestId("history-meeting").filter({ hasText: "Revisão de proposta" });
  await expect(row).toContainText("2 participantes");
  await expect(row).toContainText("Sem projeto");
  await expect(row).toContainText("2 de 2 por fazer");
  await expect(page.getByText(/^Hoje · /)).toBeVisible();

  // "Shared with me": none.
  await page.getByRole("button", { name: "Partilhadas comigo" }).click();
  await expect(page.getByText("Nenhuma reunião com estes filtros")).toBeVisible();
  await page.getByRole("button", { name: "Todas" }).click();

  // Without accents or case; whole word only.
  await page.getByLabel("Pesquisar").fill("FORMACAO");
  await expect(page.getByText(/^1 resultado em 1 reunião$/)).toBeVisible();
  const hit = page.getByTestId("history-hit").first();
  await expect(hit).toContainText("Carla Nunes · 00:00:23");
  await expect(hit.locator("mark")).toHaveText("formação");
  await page.getByLabel("Pesquisar").fill("forma");
  await expect(page.getByText("Nenhum resultado para «forma»")).toBeVisible();
  await page.getByLabel("Pesquisar").fill("formação");
  await page.getByTestId("history-hit").first().click();
  await expect(page).toHaveURL(/\/pt\/reunioes\/[\w-]+\?t=23000$/);
  await expect(page.getByRole("tab", { name: "Transcrição" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.locator('[data-testid="transcript-line"][data-highlighted]')).toContainText(
    "A formação pode ficar num orçamento separado?",
  );
});

test("tasks: new task outside a meeting, drag to In progress and open in the panel", async ({
  page,
}) => {
  await signIn(page, at("joana.faria"));
  await page.getByRole("link", { name: "Tarefas" }).click();
  await expect(page.getByRole("heading", { name: "Tarefas" })).toBeVisible();
  // A user only has "My tasks".
  await expect(page.getByRole("button", { name: "Equipa" })).toHaveCount(0);
  await expect(page.getByText("Só podes mover e alterar as tuas tarefas.")).toBeVisible();

  await page.getByRole("button", { name: "Nova tarefa" }).click();
  const panel = page.getByRole("dialog", { name: "Nova tarefa" });
  await expect(panel.getByLabel("Responsável")).toHaveValue("Joana Faria (tu)");
  await panel.getByLabel("Tarefa").fill("Ligar ao fornecedor a remarcar a chamada");
  await panel.getByLabel("Projeto").click();
  await page.getByRole("option", { name: /2026-014/ }).click();
  await panel.getByRole("button", { name: "Criar tarefa" }).click();
  await expect(toasts(page).filter({ hasText: "Tarefa criada" })).toBeVisible();

  const todo = page.getByTestId("column-TODO");
  const doing = page.getByTestId("column-DOING");
  const card = todo.getByTestId("task-card").filter({ hasText: "Ligar ao fornecedor" });
  await expect(card).toContainText("Sem reunião");
  await expect(card).toContainText("2026-014");
  await card.dragTo(doing);
  await expect(toasts(page).filter({ hasText: "Movida para Em curso" })).toBeVisible();
  await expect(
    doing.getByTestId("task-card").filter({ hasText: "Ligar ao fornecedor" }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page
      .getByTestId("column-DOING")
      .getByTestId("task-card")
      .filter({ hasText: "Ligar ao fornecedor" }),
  ).toBeVisible();

  // By keyboard: open the task and change the Status.
  await page
    .getByTestId("column-DOING")
    .getByRole("button", { name: /Ligar ao fornecedor/ })
    .click();
  const edit = page.getByRole("dialog", { name: "Tarefa" });
  await expect(edit).toContainText("Criada fora de uma reunião");
  await expect(edit).toContainText(/Criada por Joana Faria · /);
  await edit.getByLabel("Estado").click();
  await page.getByRole("option", { name: "Feito" }).click();
  await edit.getByRole("button", { name: "Guardar" }).click();
  await expect(toasts(page).filter({ hasText: "Tarefa atualizada" })).toBeVisible();
  await expect(
    page
      .getByTestId("column-DONE")
      .getByTestId("task-card")
      .filter({ hasText: "Ligar ao fornecedor" }),
  ).toBeVisible();
});

// The meeting's "back" link and the underlined tab follow the screen it was opened from, just as it
// was; without an origin, the Calendar. Uses the meeting recorded above.
test.describe("going back from the meeting", () => {
  const MEETING = "Revisão de proposta";
  const back = (page: Page, name: string) =>
    page.getByRole("main").getByRole("link", { name, exact: true });
  const tab = (page: Page, name: string) =>
    page.getByRole("navigation", { name: "Navegação principal" }).getByRole("link", { name });

  test("coming from History with a search, back says History and keeps the search and filters; the underlined tab is History", async ({
    page,
  }) => {
    await signIn(page, at("joana.faria"));
    await tab(page, "Histórico").click();
    await page.getByRole("button", { name: "Todas" }).click();
    await page.getByLabel("Pesquisar").fill("formacao");
    await expect(page).toHaveURL(/[?&]q=formacao/);
    const from = page.url();
    await page.getByTestId("history-hit").first().click();
    await expect(page).toHaveURL(/\/pt\/reunioes\//);
    await expect(tab(page, "Histórico")).toHaveAttribute("aria-current", "page");
    await expect(tab(page, "Agenda")).not.toHaveAttribute("aria-current", "page");
    await back(page, "Histórico").click();
    await expect(page).toHaveURL(from);
    await expect(page.getByLabel("Pesquisar", { exact: true })).toHaveValue("formacao");
  });

  test("coming from the Calendar, back says Calendar and returns to the same week", async ({
    page,
  }) => {
    // Recorded now: on a weekend it would not appear in the Calendar (Monday to Friday).
    execSync(`pnpm exec tsx tests/e2e/to-monday.mts ${E2E_DOMAINS.history}`, { stdio: "inherit" });
    await signIn(page, at("joana.faria"));
    await page.getByRole("link", { name: "Semana seguinte" }).click();
    await expect(page).toHaveURL(/[?&]semana=/);
    await page.getByRole("link", { name: "Semana anterior" }).click();
    await expect(
      page
        .getByRole("main")
        .getByRole("link", { name: /Revisão de proposta/ })
        .first(),
    ).toBeVisible();
    const from = page.url();
    expect(from).toMatch(/[?&]semana=\d{4}-\d{2}-\d{2}/);
    await page
      .getByRole("main")
      .getByRole("link", { name: /Revisão de proposta/ })
      .first()
      .click();
    await expect(page).toHaveURL(/\/pt\/reunioes\//);
    await expect(tab(page, "Agenda")).toHaveAttribute("aria-current", "page");
    await back(page, "Agenda").click();
    await expect(page).toHaveURL(from);
  });

  // This meeting's tasks are not Joana's (the board only shows hers): she opens it through the
  // bell.
  test("coming from Tasks through the bell, back says Tasks", async ({ page }) => {
    await signIn(page, at("joana.faria"));
    await tab(page, "Tarefas").click();
    await expect(page).toHaveURL(/\/pt\/tarefas$/);
    await page.getByRole("button", { name: /^Notificações/ }).click();
    await page
      .locator("ul button", { hasText: `Resumo pronto: ${MEETING}` })
      .first()
      .click();
    await expect(page).toHaveURL(/\/pt\/reunioes\//);
    await expect(tab(page, "Tarefas")).toHaveAttribute("aria-current", "page");
    await back(page, "Tarefas").click();
    await expect(page).toHaveURL(/\/pt\/tarefas$/);
  });

  test("opened through the bell on another screen, back leads to that screen", async ({ page }) => {
    await signIn(page, at("joana.faria"));
    await tab(page, "Histórico").click();
    await expect(page).toHaveURL(/\/pt\/historico$/);
    await page.getByRole("button", { name: /^Notificações/ }).click();
    await page
      .locator("ul button", { hasText: `Resumo pronto: ${MEETING}` })
      .first()
      .click();
    await expect(page).toHaveURL(/\/pt\/reunioes\//);
    await expect(tab(page, "Histórico")).toHaveAttribute("aria-current", "page");
    await back(page, "Histórico").click();
    await expect(page).toHaveURL(/\/pt\/historico$/);
  });

  test("opened directly (email link or reloaded), back says Calendar", async ({ page }) => {
    await signIn(page, at("joana.faria"));
    await page.goto("/pt/historico?periodo=tudo");
    await page.getByTestId("history-meeting").filter({ hasText: MEETING }).first().click();
    await expect(page).toHaveURL(/\/pt\/reunioes\//);
    await expect(back(page, "Histórico")).toBeVisible();
    await page.reload();
    await expect(back(page, "Agenda")).toBeVisible();
    await expect(tab(page, "Agenda")).toHaveAttribute("aria-current", "page");
    // An email link: a new tab, without an origin screen.
    const other = await page.context().newPage();
    await other.goto(page.url());
    await expect(back(other, "Agenda")).toBeVisible();
    await back(other, "Agenda").click();
    await expect(other).toHaveURL(/\/pt\/agenda$/);
  });

  test("in English, back says the screen's name in English", async ({ page }) => {
    await signIn(page, at("joana.faria"));
    await page.goto("/en/history?periodo=tudo");
    await page.getByTestId("history-meeting").filter({ hasText: MEETING }).first().click();
    await expect(page).toHaveURL(/\/en\/meetings\//);
    await back(page, "History").click();
    await expect(page).toHaveURL(/\/en\/history\?periodo=tudo$/);
  });

  // Last: stores English as Joana's language.
  test("switching language in the meeting keeps the origin screen", async ({ page }) => {
    await signIn(page, at("joana.faria"));
    await page.goto("/pt/historico?periodo=tudo");
    await page.getByTestId("history-meeting").filter({ hasText: MEETING }).first().click();
    await expect(back(page, "Histórico")).toBeVisible();
    await page.getByRole("button", { name: "Perfil" }).click();
    await page.getByRole("group", { name: "Idioma" }).getByRole("button", { name: "EN" }).click();
    await expect(page).toHaveURL(/\/en\/meetings\//);
    await expect(back(page, "History")).toBeVisible();
    await expect(
      page
        .getByRole("navigation", { name: "Main navigation" })
        .getByRole("link", { name: "History" }),
    ).toHaveAttribute("aria-current", "page");
    await page.keyboard.press("Escape");
    await back(page, "History").click();
    await expect(page).toHaveURL(/\/en\/history\?periodo=tudo$/);
  });
});
