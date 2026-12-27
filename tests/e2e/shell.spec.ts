import { expect, test, type Page } from "@playwright/test";
import { E2E_DOMAINS } from "./constants";
import { DEVELOPER_EMAIL, PASSWORD, signIn } from "./helpers";

// Top bar, profile menu, bell and notices. Each test uses a person from the "barra" copy of the
// example company; in series, because some change preferences that others see.
test.describe.configure({ mode: "serial" });

const at = (name: string) => `${name}@${E2E_DOMAINS.shell}`;
const menu = (page: Page) => page.getByRole("button", { name: "Perfil" });
const toast = (page: Page) => page.locator("[data-sonner-toast]");

test.describe("top bar", () => {
  test("admin: Calendar, History, Tasks and Admin; the active one in a blue pill", async ({
    page,
  }) => {
    await signIn(page, at("rui.almeida"));
    const nav = page.getByRole("navigation", { name: "Navegação principal" });
    await expect(nav.getByRole("link")).toHaveText(["Agenda", "Histórico", "Tarefas", "Gestão"]);
    const agenda = nav.getByRole("link", { name: "Agenda" });
    await expect(agenda).toHaveAttribute("aria-current", "page");
    // Blue-tint pill with primary text at 700.
    await expect(agenda).toHaveCSS("background-color", "rgb(220, 228, 245)");
    await expect(agenda).toHaveCSS("font-weight", "700");

    await nav.getByRole("link", { name: "Gestão" }).click();
    await expect(page).toHaveURL(/\/pt\/gestao$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Gestão");
    await expect(nav.getByRole("link", { name: "Gestão" })).toHaveAttribute("aria-current", "page");

    // Measurements: 64 px bar, only "transcriber" (no company logo).
    const header = (await page.locator("header").boundingBox())!;
    expect(Math.round(header.height)).toBe(64); // border-box: the outline counts in the 64 px
    await expect(page.locator("header").getByText("transcriber", { exact: true })).toBeVisible();
  });

  test("user and PM: no Admin, and its URL redirects", async ({ page }) => {
    await signIn(page, at("joana.faria"));
    const nav = page.getByRole("navigation", { name: "Navegação principal" });
    await expect(nav.getByRole("link")).toHaveText(["Agenda", "Histórico", "Tarefas"]);
    await page.goto("/pt/gestao");
    await expect(page).toHaveURL(/\/pt\/agenda$/);
  });

  test("developer: simplified bar, no tabs and no bell", async ({ page }) => {
    await signIn(page, DEVELOPER_EMAIL);
    await expect(page).toHaveURL(/\/pt\/developer$/);
    await expect(page.getByRole("navigation", { name: "Navegação principal" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Notificações/ })).toHaveCount(0);
    await menu(page).click();
    await expect(page.getByRole("button", { name: "As minhas instruções do resumo" })).toHaveCount(
      0,
    );
    await expect(page.getByText("Emails de notificação")).toHaveCount(0);
  });
});

test.describe("profile menu", () => {
  test("name, email and the menu options; Esc closes and returns focus", async ({ page }) => {
    await signIn(page, at("sofia.rocha"));
    await menu(page).click();
    const panel = page.getByRole("dialog", { name: "Perfil" });
    await expect(panel.getByText("Sofia Rocha", { exact: true })).toBeVisible();
    await expect(panel.getByText(at("sofia.rocha"))).toBeVisible();
    await expect(panel.getByRole("group", { name: "Idioma" })).toBeVisible();
    // No Theme option: the app only has the light one.
    await expect(panel.getByRole("group", { name: "Tema" })).toHaveCount(0);
    await expect(panel.getByRole("switch", { name: "Emails de notificação" })).toBeChecked();
    await expect(panel.getByRole("button")).toContainText([
      "As minhas instruções do resumo",
      "Alterar password",
      "Ver tutorial",
      "Sair",
    ]);
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
    await expect(menu(page)).toBeFocused();
  });

  test("language: EN is stored on the person, with a notice and translated URLs", async ({
    page,
  }) => {
    await signIn(page, at("tiago.moreira"));
    await page.goto("/pt/tarefas");
    await menu(page).click();
    await page.getByRole("group", { name: "Idioma" }).getByRole("button", { name: "EN" }).click();
    await expect(page).toHaveURL(/\/en\/tasks$/);
    await expect(toast(page)).toContainText("Language changed to English");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Tasks");
    // Stored on the person: the root in Portuguese takes them to English.
    await page.goto("/pt");
    await expect(page).toHaveURL(/\/en\/calendar$/);
    await page.getByRole("button", { name: "Profile" }).click();
    await page.getByRole("group", { name: "Language" }).getByRole("button", { name: "PT" }).click();
    await expect(page).toHaveURL(/\/pt\/agenda$/);
  });

  test("switching language many times in a row leaves a single notice, in the final language", async ({
    page,
  }) => {
    await signIn(page, at("tiago.moreira"));
    // The sign-in notice disappears first (4.5 s).
    await expect(toast(page)).toHaveCount(0, { timeout: 10_000 });
    const language = page.getByRole("group", { name: /^(Idioma|Language)$/ });
    for (const target of ["EN", "PT", "EN", "PT", "EN", "PT"]) {
      // Waits for the page in the current language before checking whether the menu is open.
      await expect(
        page.getByRole("button", { name: target === "EN" ? "Perfil" : "Profile" }),
      ).toBeVisible();
      if (!(await language.isVisible())) {
        await page.getByRole("button", { name: /^(Perfil|Profile)$/ }).click();
      }
      await language.getByRole("button", { name: target }).click();
      await expect(page).toHaveURL(target === "EN" ? /\/en\// : /\/pt\//);
    }
    // Only the visible notices (when switching language Next keeps the previous page hidden).
    const shown = page.locator("[data-sonner-toast]:visible");
    await expect(shown.filter({ hasText: "Idioma alterado para português" })).toBeVisible();
    // Counts only once (no retry): without the fix, the old notices kept closing and the count
    // could pass through 1 by chance.
    await page.waitForTimeout(500);
    expect(await shown.count()).toBe(1);
  });

  test("notification emails: turn off and on again, with notices", async ({ page }) => {
    await signIn(page, at("tiago.moreira"));
    await menu(page).click();
    const emails = page.getByRole("switch", { name: "Emails de notificação" });
    await emails.click();
    await expect(emails).not.toBeChecked();
    await expect(toast(page).first()).toContainText("Emails de notificação desligados");
    await page.reload();
    await menu(page).click();
    await expect(emails).not.toBeChecked();
    await emails.click();
    await expect(emails).toBeChecked();
    await expect(page.getByText("Emails de notificação ligados")).toBeVisible();
  });

  test("my summary instructions: save, view again and cancel", async ({ page }) => {
    await signIn(page, at("tiago.moreira"));
    await menu(page).click();
    await page.getByRole("button", { name: "As minhas instruções do resumo" }).click();
    const sheet = page.getByRole("dialog", { name: "As minhas instruções do resumo" });
    await expect(sheet.getByText("Usadas quando geras o resumo «Para mim»")).toBeVisible();
    const field = sheet.getByLabel("Em que queres que o resumo se foque?");
    await expect(field).toHaveAttribute("placeholder", /geotecnia/);
    await field.fill("Foca-te nas fundações e nos prazos de obra.");
    await sheet.getByRole("button", { name: "Guardar" }).click();
    await expect(sheet).toHaveCount(0);
    await expect(page.getByText("Instruções guardadas")).toBeVisible();

    // Stored in the profile: after reloading, the text appears.
    await page.reload();
    await menu(page).click();
    await page.getByRole("button", { name: "As minhas instruções do resumo" }).click();
    await expect(field).toHaveValue("Foca-te nas fundações e nos prazos de obra.");
    // Cancel throws the draft away.
    await field.fill("Rascunho que não fica.");
    await sheet.getByRole("button", { name: "Cancelar" }).click();
    await menu(page).click();
    await page.getByRole("button", { name: "As minhas instruções do resumo" }).click();
    await expect(field).toHaveValue("Foca-te nas fundações e nos prazos de obra.");
  });

  test("change password: a wrong current one gives an error; the right one saves and notifies", async ({
    page,
  }) => {
    await signIn(page, at("rui.almeida"));
    await menu(page).click();
    await page.getByRole("button", { name: "Alterar password" }).click();
    const sheet = page.getByRole("dialog", { name: "Alterar password" });
    await expect(sheet.getByText("Usada para entrar no transcriber.")).toBeVisible();
    await sheet.getByLabel("Password atual").fill("errada-123");
    await sheet.getByLabel("Nova password", { exact: true }).fill("RuiNova2026!");
    await sheet.getByLabel("Confirmar nova password").fill("RuiNova2026!");
    await sheet.getByRole("button", { name: "Guardar" }).click();
    await expect(sheet.getByRole("alert")).toHaveText("A password atual não está certa.");

    await sheet.getByLabel("Password atual").fill(PASSWORD);
    await sheet.getByRole("button", { name: "Guardar" }).click();
    await expect(sheet).toHaveCount(0);
    await expect(page.getByText("Password alterada")).toBeVisible();
    await expect(page.getByText("Na próxima entrada usas a nova password.")).toBeVisible();
  });

  test("change password: a password already leaked elsewhere is rejected", async ({ page }) => {
    await signIn(page, at("marta.silva"));
    await menu(page).click();
    await page.getByRole("button", { name: "Alterar password" }).click();
    const sheet = page.getByRole("dialog", { name: "Alterar password" });
    await sheet.getByLabel("Password atual").fill(PASSWORD);
    await sheet.getByLabel("Nova password", { exact: true }).fill("Password1234!");
    await sheet.getByLabel("Confirmar nova password").fill("Password1234!");
    await sheet.getByRole("button", { name: "Guardar" }).click();
    await expect(sheet.getByRole("alert")).toHaveText(
      "Esta password já apareceu numa fuga de dados noutro site. Escolha outra.",
    );
    await expect(sheet).toBeVisible();
  });

  test("sign out from the menu", async ({ page }) => {
    await signIn(page, at("joana.faria"));
    await menu(page).click();
    await page.getByRole("button", { name: "Sair" }).click();
    await expect(page).toHaveURL(/\/pt\/entrar$/);
    await expect(page.getByText("Sessão terminada")).toBeVisible();
  });
});

test.describe("bell", () => {
  test("the example notifications; opening one marks it and leads to the right screen", async ({
    page,
  }) => {
    await signIn(page, at("rui.almeida"), { password: "RuiNova2026!" });
    const bell = page.getByRole("button", { name: "Notificações, 3 por ler" });
    await expect(page.getByTestId("unread-dot")).toBeVisible();
    await bell.click();
    const items = page.locator("[data-unread], #notifications-title ~ * button, ul button");
    await expect(page.locator("ul button")).toHaveCount(5);
    await expect(page.locator("ul button").first()).toContainText(
      "Resumo pronto: Entrevista com cliente",
    );
    await expect(page.locator("ul button[data-unread]")).toHaveCount(3);
    await expect(items.filter({ hasText: "atribuiu-te uma tarefa" })).toContainText(
      "«Enviar proposta revista com a formação em orçamento separado.»",
    );

    // Task assigned → Tasks.
    await page.locator("ul button", { hasText: "atribuiu-te uma tarefa" }).click();
    await expect(page).toHaveURL(/\/pt\/tarefas$/);

    // Summary ready → History, and it is no longer unread.
    await page.getByRole("button", { name: "Notificações, 3 por ler" }).click();
    await page.locator("ul button", { hasText: "Resumo pronto" }).click();
    await expect(page).toHaveURL(/\/pt\/historico$/);
    await expect(page.getByRole("button", { name: "Notificações, 2 por ler" })).toBeVisible();
  });

  test("mark all as read: the red dot disappears and stays that way", async ({ page }) => {
    await signIn(page, at("rui.almeida"), { password: "RuiNova2026!" });
    await page.getByRole("button", { name: /^Notificações, \d por ler$/ }).click();
    await page.getByRole("button", { name: "Marcar todas como lidas" }).click();
    await expect(page.locator("ul button[data-unread]")).toHaveCount(0);
    await expect(page.getByTestId("unread-dot")).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole("button", { name: "Notificações", exact: true })).toBeVisible();
    await expect(page.getByTestId("unread-dot")).toHaveCount(0);
  });
});

test.describe("notices", () => {
  test("bottom right corner, and gone after 4.5 s", async ({ page }) => {
    await signIn(page, at("sofia.rocha"));
    // "Signed in" appears after signing in.
    const card = toast(page).first();
    await expect(card).toContainText("Sessão iniciada");
    const box = (await card.boundingBox())!;
    const viewport = page.viewportSize()!;
    expect(box.x + box.width).toBeGreaterThan(viewport.width - 64);
    expect(box.y + box.height).toBeGreaterThan(viewport.height - 64);
    await expect(card).toHaveCount(0, { timeout: 7_000 });
  });
});
