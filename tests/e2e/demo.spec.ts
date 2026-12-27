import { expect, test, type Page } from "@playwright/test";

// The demo from the sign-in screen, with the banner, "View as", the simulated assistant, what is
// blocked and "Exit demo". Each test opens its own copy, without an account.

const banner = (page: Page) => page.getByRole("region", { name: "Demonstração" });
const toasts = (page: Page) => page.locator("[data-sonner-toast]");
const balloon = (page: Page) => page.locator(".driver-popover");
const progress = (page: Page) => balloon(page).locator(".driver-popover-progress-text");

/** Opens the demo; the guided tour opens by itself and, without `keepTour`, is skipped. */
async function openDemo(page: Page, { keepTour = false } = {}) {
  await page.goto("/pt/entrar");
  await expect(page.getByText("Ainda não usa o transcriber?")).toBeVisible();
  await expect(page.getByText("Abre sem registo, com dados de exemplo.")).toBeVisible();
  await page.getByRole("link", { name: "Ver demonstração" }).click();
  await page.waitForURL(/\/pt\/agenda/, { timeout: 60_000 });
  await expect(progress(page)).toHaveText("1 de 12");
  if (!keepTour) {
    await balloon(page).getByRole("button", { name: "Saltar" }).click();
    await expect(balloon(page)).toHaveCount(0);
  }
}

test("opens as admin with example data; View as switches person; leaving goes back to sign-in", async ({
  page,
}) => {
  await openDemo(page);
  await expect(banner(page)).toContainText(
    "Dados de exemplo. Nada do que fazes é guardado nem enviado.",
  );
  // "Sign in" in place of the avatar.
  await expect(page.getByRole("button", { name: "Entrar" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Perfil", exact: true })).toHaveCount(0);
  await expect(banner(page).getByRole("button", { name: "Admin" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.getByRole("link", { name: "Gestão" })).toBeVisible();

  await page.getByRole("link", { name: "Histórico" }).click();
  // Waits for History to open: a click on the meeting in the middle of the navigation is lost.
  await page.waitForURL(/\/pt\/historico/);
  await expect(page.getByRole("heading", { level: 1, name: "Histórico" })).toBeVisible();
  // Only the visible link: Next keeps the Calendar hidden, with a link to the same meeting.
  await page
    .getByRole("link", { name: /Revisão de proposta — cliente Norte/ })
    .filter({ visible: true })
    .first()
    .click();
  await expect(page.getByText("A formação passa a um orçamento separado.")).toBeVisible();
  await expect(page.getByRole("button", { name: /Versões \(2\)/ })).toBeVisible();

  await banner(page).getByRole("button", { name: "Utilizador" }).click();
  await page.waitForURL(/\/pt\/agenda/);
  await expect(banner(page).getByRole("button", { name: "Utilizador" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.getByRole("link", { name: "Gestão" })).toHaveCount(0);
  await expect(toasts(page).filter({ hasText: "Não foi possível" })).toHaveCount(0);
  // The tour opens by itself only on entry; when switching role, only from "View tutorial".
  await page.waitForTimeout(2000);
  await expect(balloon(page)).toHaveCount(0);
  await banner(page).getByRole("button", { name: "Ver tutorial" }).click();
  await expect(progress(page)).toHaveText("1 de 11");
  await balloon(page).getByRole("button", { name: "Saltar" }).click();

  await banner(page).getByRole("button", { name: "Sair da demonstração" }).click();
  await page.waitForURL(/\/pt\/entrar/);
  // No session: the Calendar sends to sign-in.
  await page.goto("/pt/agenda");
  await page.waitForURL(/\/pt\/entrar/);
});

test("the assistant is simulated; new accounts are blocked", async ({ page }) => {
  await openDemo(page);
  await page
    .getByLabel("Enviar assistente para uma reunião agora")
    .fill("https://teams.microsoft.com/l/meetup-join/19%3ameeting_demo-e2e%40thread.v2/0");
  await page.getByRole("button", { name: "Enviar assistente" }).click();
  await expect(toasts(page).first()).toContainText("Assistente enviado");
  await expect(page.getByTestId("active-assistant").first()).toContainText(
    /Em sala de espera|A gravar/,
    { timeout: 15_000 },
  );

  await page.goto("/pt/gestao");
  await page.getByRole("button", { name: "Novo utilizador" }).click();
  const sheet = page.getByRole("dialog", { name: "Novo utilizador" });
  await sheet.getByLabel("Nome").fill("Visitante Curioso");
  await sheet.getByLabel("Email").fill("visitante@exemplo.test");
  await sheet.getByRole("button", { name: "Enviar convite" }).click();
  await expect(sheet.getByRole("alert")).toHaveText(
    "Na demonstração não é possível criar contas nem enviar emails.",
  );
});

test("the admin's guided tour: 12 steps, with the most recent meeting, ending on View as", async ({
  page,
}) => {
  await openDemo(page, { keepTour: true });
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
    // The demo has no profile menu ("Sign in" in place of the avatar).
    ["Ver como", /\/pt\/gestao$/],
  ];
  for (const [index, [title, url]] of steps.entries()) {
    await expect(balloon(page).locator(".driver-popover-title")).toHaveText(title);
    await expect(progress(page)).toHaveText(`${index + 1} de 12`);
    await expect(page).toHaveURL(url);
    const last = index === steps.length - 1;
    await balloon(page)
      .getByRole("button", { name: last ? "Concluir" : "Seguinte" })
      .click();
  }
  await expect(balloon(page)).toHaveCount(0);
});
