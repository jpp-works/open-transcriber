import { expect, test, type Page } from "@playwright/test";
import { PANEL_DEVELOPER } from "./constants";
import { addDays, todayInLisbon } from "@/lib/dates";
import { formatLongDate } from "@/lib/format/dates";
import { EMAIL_DOMAIN } from "@/prisma/seed/example-company";
import { codeFrom, countEmails, fillSignIn, formError, signIn, waitForEmail } from "./helpers";

// The panel's dates count from today (the day is not fixed).
const TODAY = formatLongDate(todayInLisbon(), "pt");
const DELETION = formatLongDate(addDays(todayInLisbon(), 30), "pt");

/**
 * Confirm with the emailed code: "Send code", the code that reaches the developer and the action
 * button.
 */
async function confirmWithCode(page: Page, dialogName: string, submit: string) {
  const dialog = page.getByRole("alertdialog", { name: dialogName });
  const before = await countEmails(PANEL_DEVELOPER, "actionCode");
  await dialog.getByRole("button", { name: "Enviar código" }).click();
  const code = codeFrom(await waitForEmail(PANEL_DEVELOPER, "actionCode", before));
  await dialog.getByLabel("Código do email").fill(code);
  await dialog.getByRole("button", { name: submit }).click();
  await expect(dialog).toBeHidden();
}

// Developer panel, on the test database: the seed's companies and the other tests' copies of the
// example company.
test.describe.configure({ mode: "serial" });
const row = (page: Page, name: string) => page.getByTestId("company-row").filter({ hasText: name });

test("new company: the admin gets the password, signs in and the company becomes active", async ({
  page,
  browser,
}) => {
  // Creates the company, signs in as the new admin (the Calendar already loads the grid and the
  // settings) and returns to the panel: over 30 s in CI. Cannot be retried (the email then has an
  // account).
  test.setTimeout(90_000);
  const adminEmail = "rita.sousa@estruturas-norte.test";
  await signIn(page, PANEL_DEVELOPER);
  await page.getByRole("button", { name: "Nova empresa" }).click();
  const sheet = page.getByRole("dialog", { name: "Nova empresa" });
  // Default language: PT.
  await expect(
    sheet.getByRole("group", { name: "Idioma predefinido" }).getByRole("button", { name: "PT" }),
  ).toHaveAttribute("aria-pressed", "true");
  await sheet.getByRole("button", { name: "Criar e enviar convite" }).click();
  await expect(sheet).toContainText("Indique o nome da empresa");
  await sheet.getByLabel("Nome da empresa").fill("Estruturas do Norte, Lda.");
  await sheet.getByLabel("Nome", { exact: true }).fill("Rita Sousa");
  // An email that already has an account on the platform is not accepted.
  await sheet.getByLabel("Email").fill(`rui.almeida@${EMAIL_DOMAIN}`);
  await sheet.getByRole("button", { name: "Criar e enviar convite" }).click();
  await expect(sheet).toContainText("Este email já tem conta na plataforma.");
  const before = await countEmails(adminEmail, "companyAdmin");
  await sheet.getByLabel("Email").fill(adminEmail);
  await sheet.getByRole("button", { name: "Criar e enviar convite" }).click();
  // Creating the company and sending the invitation is slow in CI; a retry would not work (the
  // email then has an account), so wait here.
  await expect(sheet).toBeHidden({ timeout: 20_000 });
  const toasts = page.getByRole("region", { name: "Avisos" });
  await expect(toasts).toContainText("Empresa criada");
  await expect(toasts).toContainText("Rita Sousa recebe um email com uma password temporária.");
  const created = row(page, "Estruturas do Norte, Lda.");
  await expect(created).toContainText("Em configuração");
  await expect(created).toContainText("O admin ainda não entrou");

  // Recorded hours: there are no meetings yet.
  await expect(created).toContainText("0 h");
  await expect(page.getByRole("group", { name: "Horas gravadas no mês" })).toContainText("0 h");
  // While suspended, the invitation stays on the row. Reactivating returns it to "Being set up",
  // because the admin has not signed in yet.
  await created.getByRole("button", { name: "Ações para Estruturas do Norte, Lda." }).click();
  await page.getByRole("menuitem", { name: "Suspender" }).click();
  await confirmWithCode(page, "Suspender Estruturas do Norte, Lda.?", "Suspender");
  await expect(created).toContainText("Suspensa");
  await expect(created).toContainText("1 convite pendente");
  await created.getByRole("button", { name: "Ações para Estruturas do Norte, Lda." }).click();
  await page.getByRole("menuitem", { name: "Reativar" }).click();
  await confirmWithCode(page, "Reativar Estruturas do Norte, Lda.?", "Reativar");
  await expect(created).toContainText("Em configuração");

  // Resend invitation: another temporary password.
  await created.getByRole("button", { name: "Ações para Estruturas do Norte, Lda." }).click();
  await page.getByRole("menuitem", { name: "Reenviar convite ao admin" }).click();
  await expect(toasts).toContainText("Convite reenviado");
  const invitation = await waitForEmail(adminEmail, "companyAdmin", before + 1);
  expect(invitation.subject).toBe("A sua empresa no transcriber · Estruturas do Norte, Lda.");
  const lines = invitation.text.split(/\n+/);
  const password = lines[lines.findIndex((l) => l.startsWith("Entre com o seu email")) + 1]!;

  // The admin signs in, chooses their password and the company becomes active.
  const admin = await (await browser.newContext()).newPage();
  await signIn(admin, adminEmail, { password: password.trim() });
  await expect(admin).toHaveURL(/\/pt\/nova-password$/);
  await admin.getByLabel("Nova password").fill("RitaNova2026");
  await admin.getByLabel("Confirmar password").fill("RitaNova2026");
  await admin.getByRole("button", { name: "Guardar e entrar" }).click();
  await expect(admin).not.toHaveURL(/nova-password/);
  await expect(admin).toHaveURL(/\/pt\/agenda$/);
  await expect(admin.getByRole("heading", { level: 1 })).toHaveText("Agenda");

  await page.reload();
  await expect(row(page, "Estruturas do Norte, Lda.")).toContainText("Ativa");
  await expect(row(page, "Estruturas do Norte, Lda.")).not.toContainText("convite pendente");
});

test("suspend, reactivate and close with the name as confirmation", async ({ page, browser }) => {
  // The company created in the previous test, with Rita already active.
  const name = "Estruturas do Norte, Lda.";
  const ritaEmail = "rita.sousa@estruturas-norte.test";
  const rita = await (await browser.newContext()).newPage();
  await signIn(rita, ritaEmail, { password: "RitaNova2026" });
  await expect(rita.getByRole("heading", { level: 1 })).toBeVisible();

  await signIn(page, PANEL_DEVELOPER);
  const toasts = page.getByRole("region", { name: "Avisos" });
  const actions = () =>
    row(page, name)
      .getByRole("button", { name: `Ações para ${name}` })
      .click();

  // Suspend: Rita's session ends and she can no longer sign in.
  await actions();
  await expect(page.getByRole("menuitem")).toHaveText(["Suspender", "Encerrar empresa"]);
  await page.getByRole("menuitem", { name: "Suspender" }).click();
  // Asks for confirmation; cancelling changes nothing.
  const suspend = page.getByRole("alertdialog", { name: `Suspender ${name}?` });
  await expect(suspend).toContainText("as sessões abertas terminam já");
  await suspend.getByRole("button", { name: "Cancelar" }).click();
  await expect(suspend).toBeHidden();
  await expect(row(page, name)).toContainText("Ativa");
  await actions();
  await page.getByRole("menuitem", { name: "Suspender" }).click();
  // Without the emailed code it does not suspend; a wrong code is rejected.
  await expect(suspend.getByRole("button", { name: "Suspender" })).toHaveCount(0);
  const before = await countEmails(PANEL_DEVELOPER, "actionCode");
  await suspend.getByRole("button", { name: "Enviar código" }).click();
  const email = await waitForEmail(PANEL_DEVELOPER, "actionCode", before);
  expect(email.subject).toBe(`${codeFrom(email)} é o código para suspender ${name}`);
  await expect(suspend.getByLabel("Código do email")).toBeFocused();
  const wrong = codeFrom(email) === "000000" ? "111111" : "000000";
  await suspend.getByLabel("Código do email").fill(wrong);
  await suspend.getByRole("button", { name: "Suspender" }).click();
  await expect(suspend.getByRole("alert")).toHaveText(
    "Código incorreto. Verifique e tente outra vez.",
  );
  await expect(row(page, name)).toContainText("Ativa");
  await suspend.getByLabel("Código do email").fill(codeFrom(email));
  await suspend.getByRole("button", { name: "Suspender" }).click();
  await expect(suspend).toBeHidden();
  await expect(toasts).toContainText(`${name} suspensa`);
  await expect(row(page, name)).toContainText("Suspensa");
  await expect(row(page, name)).toContainText(`Desde ${TODAY}`);
  await rita.reload();
  await expect(rita).toHaveURL(/\/pt\/entrar/);
  await fillSignIn(rita, ritaEmail, "RitaNova2026");
  await expect(formError(rita)).toContainText("O acesso a esta empresa está suspenso");

  // Reactivate.
  await actions();
  await page.getByRole("menuitem", { name: "Reativar" }).click();
  await confirmWithCode(page, `Reativar ${name}?`, "Reativar");
  await expect(toasts).toContainText(`${name} reativada`);
  await expect(row(page, name)).toContainText("Ativa");

  // Close: only with the right name.
  await actions();
  await page.getByRole("menuitem", { name: "Encerrar empresa" }).click();
  const dialog = page.getByRole("alertdialog", { name: `Encerrar ${name}?` });
  await expect(dialog).toContainText(
    `Os dados são apagados a ${DELETION}; até lá pode reativá-la.`,
  );
  await expect(dialog).toContainText("As cópias de segurança guardam-nos até cerca de 60 dias");
  await expect(dialog.getByLabel("Escreva o nome da empresa para confirmar")).toBeFocused();
  const sendCode = dialog.getByRole("button", { name: "Enviar código" });
  await dialog.getByLabel("Escreva o nome da empresa para confirmar").fill("Estruturas");
  await expect(sendCode).toBeDisabled();
  await dialog.getByLabel("Escreva o nome da empresa para confirmar").fill(name);
  await confirmWithCode(page, `Encerrar ${name}?`, "Encerrar empresa");
  await expect(toasts).toContainText(`${name} encerrada`);
  await expect(toasts).toContainText(
    `Os dados são apagados a ${DELETION}. Até lá pode reativá-la.`,
  );
  await expect(row(page, name)).toContainText("A encerrar");
  await expect(row(page, name)).toContainText(`Os dados são apagados a ${DELETION}`);
  // The suspended company from the sign-in tests and this one.
  await expect(page.getByRole("group", { name: "Suspensas ou a encerrar" })).toContainText("2");

  // Until then it can be reactivated.
  await actions();
  await expect(page.getByRole("menuitem")).toHaveText(["Reativar"]);
  await page.getByRole("menuitem", { name: "Reativar" }).click();
  await confirmWithCode(page, `Reativar ${name}?`, "Reativar");
  await expect(row(page, name)).toContainText("Ativa");
});

test("the developer cannot open any company screen", async ({ page }) => {
  await signIn(page, PANEL_DEVELOPER);
  for (const path of ["/pt/agenda", "/pt/historico", "/pt/tarefas", "/pt/gestao"]) {
    await page.goto(path);
    await expect(page, path).toHaveURL(/\/pt\/developer$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Empresas");
  }
});
