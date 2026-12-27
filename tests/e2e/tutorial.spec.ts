import { expect, test, type Page } from "@playwright/test";
import { TUTORIAL_DOMAIN } from "./constants";
import { signIn } from "./helpers";

// The guided tour opens by itself on first access, changes screen by itself and, once seen or
// skipped, only returns from "View tutorial". In this company nobody has seen it and there are no
// meetings: the meeting steps highlight History.

const at = (name: string) => `${name}@${TUTORIAL_DOMAIN}`;
const balloon = (page: Page) => page.locator(".driver-popover");

async function expectStep(page: Page, title: string, progress: string) {
  await expect(balloon(page).locator(".driver-popover-title")).toHaveText(title);
  await expect(balloon(page).locator(".driver-popover-progress-text")).toHaveText(progress);
}

test("opens by itself on first access; Skip closes it and it only returns from View tutorial", async ({
  page,
}) => {
  await signIn(page, at("joana.faria"));
  await expect(page).toHaveURL(/\/pt\/agenda$/);
  await expectStep(page, "Enviar o assistente", "1 de 11");
  await expect(balloon(page)).toContainText(
    "Cola o link de uma reunião Teams, Google Meet ou Zoom e carrega em Enviar assistente.",
  );
  await expect(balloon(page).getByRole("button", { name: "Anterior" })).toBeDisabled();
  await balloon(page).getByRole("button", { name: "Seguinte" }).click();
  await expectStep(page, "Assistentes ativos", "2 de 11");
  await balloon(page).getByRole("button", { name: "Anterior" }).click();
  await expectStep(page, "Enviar o assistente", "1 de 11");

  await balloon(page).getByRole("button", { name: "Saltar" }).click();
  await expect(balloon(page)).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Agenda" })).toBeVisible();
  await page.waitForTimeout(2000);
  await expect(balloon(page)).toHaveCount(0);

  await page.getByRole("button", { name: "Perfil", exact: true }).click();
  await page.getByRole("button", { name: "Ver tutorial" }).click();
  await expectStep(page, "Enviar o assistente", "1 de 11");
  await page.keyboard.press("Escape");
  await expect(balloon(page)).toHaveCount(0);
});

test("the PM's route: changes screen by itself and ends on the profile", async ({ page }) => {
  await signIn(page, at("marta.silva"));
  const steps: [string, RegExp][] = [
    ["Enviar o assistente", /\/pt\/agenda$/],
    ["Assistentes ativos", /\/pt\/agenda$/],
    ["A tua semana", /\/pt\/agenda$/],
    // No ready meetings: History, without skipping steps.
    ["Resumo e versões", /\/pt\/historico$/],
    ["Decisões", /\/pt\/historico$/],
    ["Para mim", /\/pt\/historico$/],
    ["Partilhar e exportar", /\/pt\/historico$/],
    ["Pesquisar no histórico", /\/pt\/historico$/],
    ["Quadro de tarefas", /\/pt\/tarefas$/],
    ["Notificações", /\/pt\/tarefas$/],
    ["O teu perfil", /\/pt\/tarefas$/],
  ];
  for (const [index, [title, url]] of steps.entries()) {
    await expectStep(page, title, `${index + 1} de 11`);
    await expect(page).toHaveURL(url);
    const last = index === steps.length - 1;
    await balloon(page)
      .getByRole("button", { name: last ? "Concluir" : "Seguinte" })
      .click();
  }
  await expect(balloon(page)).toHaveCount(0);
  // Seen: it does not open by itself again.
  await page.goto("/pt/agenda");
  await expect(page.getByRole("heading", { name: "Agenda" })).toBeVisible();
  await page.waitForTimeout(2000);
  await expect(balloon(page)).toHaveCount(0);
});
