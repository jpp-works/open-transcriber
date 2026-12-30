import { expect, type Page } from "@playwright/test";

export const banner = (page: Page) => page.getByRole("region", { name: "Demonstração" });
export const toasts = (page: Page) => page.locator("[data-sonner-toast]");
export const balloon = (page: Page) => page.locator(".driver-popover");

/** Opens the demo; the guided tour opens by itself and, without `keepTour`, is skipped. */
export async function openDemo(page: Page, path = "./", { keepTour = false } = {}) {
  await page.goto(path);
  await expect(balloon(page)).toBeVisible({ timeout: 40_000 });
  if (keepTour) return;
  await page.keyboard.press("Escape");
  await expect(balloon(page)).toHaveCount(0);
}

type Tab = "Agenda" | "Histórico" | "Tarefas" | "Gestão";

/** A top bar tab. */
export async function openTab(page: Page, name: Tab) {
  await page.getByRole("navigation").getByRole("link", { name, exact: true }).first().click();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
}

export type Role = "Utilizador" | "Project manager" | "Admin";

/** "Ver como": switches to Joana (user), Marta (project manager) or Rui (admin). */
export async function viewAs(page: Page, role: Role) {
  const button = banner(page).getByRole("button", { name: role, exact: true });
  await button.click();
  await expect(page).toHaveURL(/\/pt\/agenda$/);
  await expect(button).toBeEnabled();
  await expect(button).toHaveAttribute("aria-pressed", "true");
}

/** Opens the sample meeting with two versions of the summary. */
export async function openReview(page: Page) {
  await openTab(page, "Histórico");
  await page
    .getByTestId("history-meeting")
    .filter({ hasText: "Revisão de proposta — cliente Norte" })
    .first()
    .click();
  await expect(page.getByText("A formação passa a um orçamento separado.")).toBeVisible();
}

/** Sends the simulated assistant and waits until it is recording. */
export async function sendAssistant(page: Page, slug: string) {
  await page
    .getByLabel("Enviar assistente para uma reunião agora")
    .fill(`https://teams.microsoft.com/l/meetup-join/19%3ameeting_${slug}%40thread.v2/0`);
  await page.getByRole("button", { name: "Enviar assistente" }).click();
  await expect(toasts(page).first()).toContainText("Assistente enviado");
  await expect(recording(page)).toBeVisible({ timeout: 20_000 });
}

// Exact text: while it waits, the assistant says "…para começar a gravar".
export const recording = (page: Page) =>
  page.getByTestId("active-assistant").filter({ has: page.getByText("A gravar", { exact: true }) });

/** Takes the assistant out: what was recorded is transcribed and summarised. */
export async function removeAssistant(page: Page) {
  await recording(page).getByRole("button", { name: "Retirar assistente" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Retirar assistente" }).click();
}
