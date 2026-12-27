import { expect, test, type Page } from "@playwright/test";
import { E2E_DOMAINS } from "./constants";
import { signIn } from "./helpers";

// Send the assistant by link, the "Active assistants" panel, remove and "Try again", with the
// simulated Recall.ai (each status in 0.4 s; records 12 s and leaves by itself). In series: the
// admin sees the whole company's assistants, and each test leaves the panel empty.
test.describe.configure({ mode: "serial" });

const at = (name: string) => `${name}@${E2E_DOMAINS.agenda}`;
const panel = (page: Page) => page.getByRole("region", { name: "Assistentes ativos" });
const items = (page: Page) => page.getByTestId("active-assistant");
const toasts = (page: Page) => page.locator("[data-sonner-toast]");
const send = async (page: Page, link: string) => {
  await page.getByLabel("Enviar assistente para uma reunião agora").fill(link);
  await page.getByRole("button", { name: "Enviar assistente" }).click();
};

test("missing or invalid link: notice and the field marked", async ({ page }) => {
  await signIn(page, at("joana.faria"));
  await page.getByRole("button", { name: "Enviar assistente" }).click();
  await expect(toasts(page).first()).toContainText("Falta o link da reunião");
  await send(page, "https://webex.com/meet/x");
  await expect(toasts(page).filter({ hasText: "Link inválido" })).toContainText(
    "Usa o link de uma reunião Teams, Google Meet ou Zoom.",
  );
  await expect(page.getByLabel("Enviar assistente para uma reunião agora")).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  await expect(panel(page)).toContainText("Nenhum assistente numa reunião");
});

test("send: waiting room → recording → transcript; leaves the panel when ready", async ({
  page,
}) => {
  await signIn(page, at("tiago.moreira"));
  // Enter sends too.
  await page
    .getByLabel("Enviar assistente para uma reunião agora")
    .fill("https://teams.microsoft.com/l/meetup-join/19%3ameeting_e2e%40thread.v2/0");
  await page.getByLabel("Enviar assistente para uma reunião agora").press("Enter");
  await expect(toasts(page).first()).toContainText("Assistente enviado");
  await expect(items(page)).toHaveCount(1);
  await expect(items(page)).toContainText("Reunião Teams");
  await expect(items(page)).toContainText("Teams · Enviado por link");
  await expect(items(page)).toContainText("Em sala de espera");
  await expect(items(page)).toContainText("Aceita o assistente na reunião para começar a gravar.");

  // In under 5 s the panel asks again and it is already recording.
  await expect(items(page)).toContainText("A gravar", { timeout: 10_000 });
  await expect(items(page)).toContainText("A transcrição fica pronta no fim da reunião.");
  await expect(items(page).getByLabel("Tempo de gravação")).toHaveText(/^\d\d:\d\d$/);
  await expect(toasts(page).filter({ hasText: "começou a gravar" })).toHaveCount(1);

  // After 12 s it leaves by itself; transcript stored: Ready, and it leaves the panel.
  await expect(panel(page)).toContainText("Nenhum assistente numa reunião", { timeout: 30_000 });
});

test("removing while recording asks for confirmation; what was recorded is processed", async ({
  page,
}) => {
  await signIn(page, at("sofia.rocha"));
  await send(page, "https://zoom.us/j/111222333");
  await expect(items(page)).toContainText("A gravar", { timeout: 10_000 });
  await items(page).getByRole("button", { name: "Retirar assistente" }).click();
  const confirm = page.getByRole("alertdialog", {
    name: "Retirar o assistente de «Reunião Zoom»?",
  });
  await expect(confirm).toContainText("O que já foi gravado é transcrito e resumido na mesma.");
  await confirm.getByRole("button", { name: "Cancelar" }).click();
  await expect(items(page)).toContainText("A gravar");
  await items(page).getByRole("button", { name: "Retirar assistente" }).click();
  await confirm.getByRole("button", { name: "Retirar assistente" }).click();
  await expect(toasts(page).filter({ hasText: "Assistente retirado" })).toContainText(
    "A gravação até aqui vai ser processada.",
  );
  await expect(panel(page)).toContainText("Nenhum assistente numa reunião", { timeout: 15_000 });
});

test("removing from the waiting room: leaves without recording, without a failure notice", async ({
  page,
}) => {
  await signIn(page, at("rui.almeida"));
  await send(page, "https://meet.google.com/abc-defg-hij?simular=sala-de-espera");
  await expect(items(page)).toContainText("Em sala de espera");
  await items(page).getByRole("button", { name: "Retirar assistente" }).click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText(
    "O assistente sai da sala de espera e esta reunião não é gravada.",
  );
  await confirm.getByRole("button", { name: "Retirar assistente" }).click();
  await expect(toasts(page).filter({ hasText: "Assistente retirado" })).toContainText(
    "O assistente saiu da reunião.",
  );
  await expect(panel(page)).toContainText("Nenhum assistente numa reunião", { timeout: 15_000 });
});

test("a link that does not exist: Failed with the reason, a bell notice and Try again", async ({
  page,
}) => {
  await signIn(page, at("joana.faria"));
  await send(page, "https://zoom.us/j/999?simular=link-invalido");
  await expect(items(page)).toContainText("Falhou", { timeout: 10_000 });
  await expect(items(page)).toContainText("O link da reunião não é válido ou expirou.");
  // The bell notifies whoever sent it.
  await page.reload();
  await page.getByRole("button", { name: /^Notificações, \d+ por ler$/ }).click();
  const bell = page.locator('[aria-labelledby="notifications-title"] ul button');
  await expect(bell.first()).toContainText("O assistente não entrou em «Reunião Zoom»");
  await expect(bell.first()).toContainText("O link da reunião não é válido ou expirou.");
  await page.keyboard.press("Escape");

  // Try again: a new assistant for the same meeting (it fails again: the link is bad).
  await items(page).getByRole("button", { name: "Tentar de novo" }).click();
  await expect(toasts(page).filter({ hasText: "Assistente enviado" })).toHaveCount(1);
  await expect(items(page)).toHaveCount(1);
});

test("each person sees the assistants they sent; the admin sees them all", async ({ browser }) => {
  const joana = await browser.newPage();
  await signIn(joana, at("joana.faria"));
  await send(joana, "https://teams.microsoft.com/l/meetup-join/so-da-joana?simular=sala-de-espera");
  await expect(items(joana).filter({ hasText: "Em sala de espera" })).toHaveCount(1);

  const marta = await browser.newPage();
  await signIn(marta, at("marta.silva"));
  await expect(items(marta).filter({ hasText: "Em sala de espera" })).toHaveCount(0);

  const rui = await browser.newPage();
  await signIn(rui, at("rui.almeida"));
  await expect(items(rui).filter({ hasText: "Em sala de espera" })).toHaveCount(1);

  // Clean-up: Joana removes hers.
  await items(joana)
    .filter({ hasText: "Em sala de espera" })
    .getByRole("button", { name: "Retirar assistente" })
    .click();
  await joana.getByRole("alertdialog").getByRole("button", { name: "Retirar assistente" }).click();
  // Close only after it leaves: closing before may cancel the request and leave it for the next test.
  await expect(items(joana).filter({ hasText: "Em sala de espera" })).toHaveCount(0, {
    timeout: 15_000,
  });
  await Promise.all([joana.close(), marta.close(), rui.close()]);
});

test("sending with a project: the notice goes, and the meeting is in that project", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await signIn(page, at("joana.faria"));
  const project = page.getByRole("combobox", { name: "Projeto" });
  const help = page.getByText("Sem projeto, o resumo não usa o contexto do projeto.");
  await expect(project).toHaveText("Sem projeto");
  await expect(help).toBeVisible();
  await project.click();
  // Only those of Joana's team.
  await expect(page.getByRole("option")).toHaveText([
    "Sem projeto",
    "2026-014 Projeto Aurora",
    "2026-021 Portal de clientes",
  ]);
  await page.getByRole("option", { name: /Portal de clientes/ }).click();
  await expect(help).toHaveCount(0);
  await send(page, "https://teams.microsoft.com/l/meetup-join/com-projeto");
  await expect(toasts(page).filter({ hasText: "Assistente enviado" })).toBeVisible();
  // The field goes back to the start, for the next meeting.
  await expect(project).toHaveText("Sem projeto");
  // Removed right away: recorded hours add up in the developer panel (another test). It leaves the
  // panel when ready (the one that failed on Zoom stays there).
  const mine = items(page).filter({ hasText: "Reunião Teams" });
  await expect(mine).toContainText("A gravar", { timeout: 10_000 });
  await mine.getByRole("button", { name: "Retirar assistente" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Retirar assistente" }).click();
  await expect(mine).toHaveCount(0, { timeout: 20_000 });

  await page.goto("/pt/historico");
  await expect(
    page.getByTestId("history-meeting").filter({ hasText: "2026-021" }).first(),
  ).toBeVisible();
});
