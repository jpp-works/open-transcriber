import { expect, test, type Locator, type Page } from "@playwright/test";
import { E2E_DOMAINS } from "./constants";
import { countEmails, fillSignIn, signIn, waitForEmail } from "./helpers";

// Admin › Users and Projects, on the "gestao" copy of the example company. In series: the tests
// change people and projects.
test.describe.configure({ mode: "serial" });

const at = (name: string) => `${name}@${E2E_DOMAINS.management}`;
const rows = (page: Page) => page.getByTestId("member-row");
const row = (page: Page, name: string) => rows(page).filter({ hasText: name });
const toasts = (page: Page) => page.locator("[data-sonner-toast]");

test.describe("users", () => {
  test("the users list, with filters by access and status", async ({ page }) => {
    await signIn(page, at("rui.almeida"));
    await page.goto("/pt/gestao");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Gestão");
    await expect(
      page.getByRole("navigation", { name: "Área de gestão" }).getByRole("link"),
    ).toHaveText([
      "Utilizadores",
      "Projetos",
      "Partilha automática",
      "Assistente e integrações",
      "Definições",
    ]);
    // In order of arrival; Luís is inactive and does not appear under "Active and invited".
    await expect(rows(page).locator("th .font-medium")).toHaveText([
      "Rui Almeida",
      "Marta Silva",
      "Sofia Rocha",
      "Joana Faria",
      "Tiago Moreira",
      "Inês Carvalho",
    ]);
    await expect(page.getByText("6 utilizadores")).toBeVisible();
    await expect(row(page, "Rui Almeida")).toContainText("Admin");
    await expect(row(page, "Rui Almeida")).toContainText(`Diretor · ${at("rui.almeida")}`);
    await expect(row(page, "Inês Carvalho")).toContainText("Convite enviado");

    await page.getByRole("combobox", { name: "Acesso" }).click();
    await page.getByRole("option", { name: "Project manager" }).click();
    await expect(rows(page)).toHaveCount(2);
    await page.getByRole("combobox", { name: "Acesso" }).click();
    await page.getByRole("option", { name: "Todos os acessos" }).click();
    await page.getByRole("combobox", { name: "Estado" }).click();
    await page.getByRole("option", { name: "Inativos" }).click();
    await expect(rows(page)).toHaveCount(1);
    await expect(row(page, "Luís Pires")).toContainText("Inativo");
    await page.getByRole("combobox", { name: "Estado" }).click();
    await page.getByRole("option", { name: "Todos" }).click();
    await page.getByPlaceholder("Procurar por nome ou email").fill("sofia");
    await expect(rows(page)).toHaveCount(1);
  });

  test("the table is aligned and the Edit button is whole, on tablets and computers", async ({
    page,
  }) => {
    await signIn(page, at("rui.almeida"));
    await page.goto("/pt/gestao");
    await expect(row(page, "Marta Silva")).toContainText("Project manager");
    for (const width of [768, 1024, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      // The "Name" heading starts where the rows do.
      const start = (cell: Locator) =>
        cell.evaluate(
          (el) => el.getBoundingClientRect().x + parseFloat(getComputedStyle(el).paddingLeft),
        );
      expect(await start(page.getByRole("columnheader", { name: "Nome" }))).toBeCloseTo(
        await start(row(page, "Marta Silva").getByRole("rowheader")),
        0,
      );
      const card = (await page.getByRole("table").locator("..").boundingBox())!;
      const edit = (await page.getByRole("button", { name: "Editar Marta Silva" }).boundingBox())!;
      expect(edit.x + edit.width).toBeLessThan(card.x + card.width);
    }
  });

  test("new user: emailed invitation; signs in, sets the password and becomes active", async ({
    page,
    browser,
  }) => {
    const email = "bruno.lima@gestao.example.test";
    await signIn(page, at("rui.almeida"));
    await page.goto("/pt/gestao");
    await page.getByRole("button", { name: "Novo utilizador" }).click();
    const sheet = page.getByRole("dialog", { name: "Novo utilizador" });
    await expect(sheet).toContainText("A pessoa recebe um email com uma password temporária");
    await expect(sheet).toContainText("Envia o assistente e vê as reuniões partilhadas com ele.");
    await sheet.getByRole("button", { name: "Enviar convite" }).click();
    await expect(sheet).toContainText("Indique o nome.");
    await sheet.getByLabel("Nome").fill("Bruno Lima");
    await sheet.getByLabel("Email").fill(at("marta.silva"));
    await sheet.getByLabel("Função").fill("Engenheiro");
    await sheet.getByLabel("Portal de clientes").check();
    await sheet.getByRole("button", { name: "Enviar convite" }).click();
    await expect(sheet.getByRole("alert")).toHaveText("Já existe um utilizador com este email.");
    const before = await countEmails(email, "invitation");
    await sheet.getByLabel("Email").fill(email);
    await sheet.getByRole("button", { name: "Enviar convite" }).click();
    await expect(sheet).toBeHidden();
    await expect(toasts(page).first()).toContainText("Convite enviado");
    await expect(row(page, "Bruno Lima")).toContainText("Convite enviado");

    const invitation = await waitForEmail(email, "invitation", before);
    expect(invitation.subject).toContain("Convite para o transcriber");
    const lines = invitation.text.split(/\n+/);
    const password = lines[lines.findIndex((l) => l.startsWith("Entre com o seu email")) + 1]!;
    const bruno = await (await browser.newContext()).newPage();
    await signIn(bruno, email, { password: password.trim() });
    await expect(bruno).toHaveURL(/\/pt\/nova-password$/);
    await bruno.getByLabel("Nova password").fill("BrunoNovo2026");
    await bruno.getByLabel("Confirmar password").fill("BrunoNovo2026");
    await bruno.getByRole("button", { name: "Guardar e entrar" }).click();
    await expect(bruno).toHaveURL(/\/pt\/agenda$/);

    await page.reload();
    await expect(row(page, "Bruno Lima")).toContainText("Ativo");
  });

  test("edit: the project they manage appears fixed; the PM does not lose access without leaving the PM role", async ({
    page,
  }) => {
    await signIn(page, at("rui.almeida"));
    await page.goto("/pt/gestao");
    await page.getByRole("button", { name: "Editar Marta Silva" }).click();
    const sheet = page.getByRole("dialog", { name: "Editar utilizador" });
    const aurora = sheet.getByRole("checkbox", { name: /Projeto Aurora/ });
    await expect(aurora).toBeChecked();
    await expect(aurora).toBeDisabled();
    await sheet.getByRole("combobox", { name: "Acesso" }).click();
    await page.getByRole("option", { name: "Utilizador" }).click();
    await sheet.getByRole("button", { name: "Guardar" }).click();
    await expect(sheet.getByRole("alert")).toContainText(
      "Esta pessoa ainda é project manager de projetos",
    );
  });

  test("deactivating asks for confirmation; the person can no longer sign in", async ({
    page,
    browser,
  }) => {
    await signIn(page, at("rui.almeida"));
    await page.goto("/pt/gestao");
    await page.getByRole("button", { name: "Editar Tiago Moreira" }).click();
    const sheet = page.getByRole("dialog", { name: "Editar utilizador" });
    await sheet.getByRole("switch", { name: "Acesso ativo" }).click();
    await sheet.getByRole("button", { name: "Guardar" }).click();
    const confirm = page.getByRole("alertdialog", { name: "Desativar Tiago Moreira?" });
    await expect(confirm).toContainText("ficam guardados");
    await confirm.getByRole("button", { name: "Desativar" }).click();
    await expect(toasts(page).first()).toContainText("Utilizador atualizado");
    await expect(row(page, "Tiago Moreira")).toHaveCount(0);

    const tiago = await (await browser.newContext()).newPage();
    await tiago.goto("/pt/entrar");
    await fillSignIn(
      tiago,
      at("tiago.moreira"),
      process.env.SEED_PASSWORD || "Only-For-Tests-4471",
    );
    await expect(tiago.locator("form p[role=alert]")).toContainText("Esta conta está desativada");
  });

  test("the admin cannot deactivate themselves", async ({ page }) => {
    await signIn(page, at("rui.almeida"));
    await page.goto("/pt/gestao");
    await page.getByRole("button", { name: "Editar Rui Almeida" }).click();
    await expect(
      page.getByRole("dialog", { name: "Editar utilizador" }).getByRole("switch"),
    ).toBeDisabled();
  });
});

test.describe("projects", () => {
  test("list, detail, new project with a suggested code and edit", async ({ page }) => {
    await signIn(page, at("rui.almeida"));
    await page.goto("/pt/gestao?separador=projetos");
    const list = page.getByRole("region", { name: "Projetos" });
    await expect(list.getByRole("button")).toContainText([
      "Projeto Aurora",
      "Portal de clientes",
      "Migração do ERP",
    ]);
    const details = page.getByRole("region", { name: "Dados do projeto" });
    await expect(details).toContainText("2026-014");
    await expect(details).toContainText("Marta Silva");

    // The project without a PM shows the notice.
    await list.getByRole("button", { name: /Migração do ERP/ }).click();
    await expect(details).toContainText("Indique pelo menos um project manager");

    await page.getByRole("button", { name: "Novo projeto" }).click();
    const sheet = page.getByRole("dialog", { name: "Novo projeto" });
    // The next number of the current year.
    await expect(sheet.getByLabel("Código")).toHaveValue(/^\d{4}-\d{3}$/);
    await sheet.getByLabel("Código").fill("2026-014");
    await sheet.getByLabel("Nome").fill("Ponte do Norte");
    await sheet.getByRole("button", { name: "Criar" }).click();
    await expect(sheet.getByRole("alert")).toHaveText("Já existe um projeto com este código.");
    await sheet.getByLabel("Código").fill("2026-040");
    await sheet.getByRole("button", { name: "Criar" }).click();
    await expect(sheet).toBeHidden();
    await expect(toasts(page).first()).toContainText("Projeto criado");
    await expect(details).toContainText("Ponte do Norte");
    await expect(page.getByRole("region", { name: "Equipa com acesso" })).toContainText(
      "Ninguém com acesso",
    );

    await details.getByRole("button", { name: "Editar" }).click();
    const edit = page.getByRole("dialog", { name: "Editar projeto" });
    await expect(edit.getByLabel("Código")).toHaveValue("2026-040");
    await edit.getByLabel("Cliente").fill("Cliente Norte");
    await edit.getByRole("button", { name: "Guardar" }).click();
    await expect(edit).toBeHidden();
    await expect(details).toContainText("Cliente Norte");
  });

  test("PMs and team: only a PM or admin as PM; save and discard", async ({ page }) => {
    await signIn(page, at("rui.almeida"));
    await page.goto("/pt/gestao?separador=projetos");
    await page
      .getByRole("region", { name: "Projetos" })
      .getByRole("button", { name: /Ponte do Norte/ })
      .click();
    const details = page.getByRole("region", { name: "Dados do projeto" });
    const team = page.getByRole("region", { name: "Equipa com acesso" });
    // Switching project recreates the panel: wait for the chosen one before opening the lists.
    await expect(details.getByRole("heading", { name: "Ponte do Norte" })).toBeVisible();

    await details.getByRole("combobox", { name: "Adicionar project manager" }).click();
    // Only those with PM or admin access.
    await expect(page.getByRole("option")).toHaveText([
      "Rui Almeida",
      "Marta Silva",
      "Sofia Rocha",
    ]);
    await page.getByRole("option", { name: "Sofia Rocha" }).click();
    await team.getByRole("combobox", { name: "Adicionar pessoa" }).click();
    // Sofia is already PM: she does not appear for the team.
    await expect(page.getByRole("option", { name: "Sofia Rocha" })).toHaveCount(0);
    await page.getByRole("option", { name: "Joana Faria" }).click();
    await expect(page.getByText("Há alterações por guardar")).toBeVisible();

    // Discard goes back to what is stored.
    await page.getByRole("button", { name: "Descartar" }).click();
    await expect(details).toContainText("Indique pelo menos um project manager");

    await details.getByRole("combobox", { name: "Adicionar project manager" }).click();
    await page.getByRole("option", { name: "Sofia Rocha" }).click();
    await team.getByRole("combobox", { name: "Adicionar pessoa" }).click();
    await page.getByRole("option", { name: "Joana Faria" }).click();
    await page.getByRole("button", { name: "Guardar alterações" }).click();
    await expect(toasts(page).first()).toContainText("Alterações guardadas");
    await page.reload();
    await expect(details).toContainText("Sofia Rocha");
    await expect(team).toContainText("Joana Faria");

    // And for Joana, the project appears under "Projects with access".
    await page.goto("/pt/gestao");
    await page.getByRole("button", { name: "Editar Joana Faria" }).click();
    await expect(
      page.getByRole("dialog", { name: "Editar utilizador" }).getByRole("checkbox", {
        name: /Ponte do Norte/,
      }),
    ).toBeChecked();
  });
});

// Auto-sharing and Settings.
test.describe("auto-sharing", () => {
  test("new rule, error without recipients, turn off, edit and delete with confirmation", async ({
    page,
  }) => {
    await signIn(page, at("rui.almeida"));
    await page.goto("/pt/gestao?separador=partilha");
    await expect(page.getByText(/partilha-a automaticamente segundo estas regras/)).toBeVisible();

    await page.getByRole("button", { name: "Nova regra" }).click();
    const sheet = page.getByRole("dialog", { name: "Nova regra" });
    // By default: meetings of the first project, with the team and the tasks.
    await expect(sheet.getByRole("combobox", { name: "Quando a reunião" })).toHaveText(
      "é de um projeto",
    );
    await sheet.getByLabel("Equipa do projeto").click();
    await sheet.getByRole("button", { name: "Guardar regra" }).click();
    await expect(sheet.getByText("Escolhe pelo menos um destinatário.")).toBeVisible();
    await sheet.getByLabel(/Sofia Rocha/).click();
    await sheet.getByLabel(/Marta Silva/).click();
    await sheet.getByRole("button", { name: "Guardar regra" }).click();
    await expect(toasts(page).first()).toContainText("Regra criada");
    const card = page.getByRole("region", { name: "Reuniões de Projeto Aurora" });
    await expect(card).toContainText("Marta Silva");
    await expect(card).toContainText("Sofia Rocha");
    await expect(card).toContainText("Inclui: resumo e decisões, tarefas");

    await card.getByRole("switch").click();
    await expect(toasts(page).first()).toContainText("Regra desativada");
    await page.reload();
    await expect(card.getByRole("switch")).not.toBeChecked();

    await card.getByRole("button", { name: "Editar" }).click();
    const edit = page.getByRole("dialog", { name: "Editar regra" });
    await edit.getByRole("combobox", { name: "Quando a reunião" }).click();
    await page.getByRole("option", { name: "tem participantes externos" }).click();
    await edit.getByLabel("Participantes externos, por email").click();
    await edit.getByLabel("Transcrição completa").click();
    await edit.getByRole("button", { name: "Guardar regra" }).click();
    await expect(toasts(page).first()).toContainText("Regra atualizada");
    const external = page.getByRole("region", { name: "Reuniões com participantes externos" });
    await expect(external).toContainText("Participantes externos, por email");
    await expect(external).toContainText("Inclui: resumo e decisões, tarefas, transcrição");

    await external.getByRole("button", { name: "Editar" }).click();
    await page.getByRole("button", { name: "Eliminar regra" }).click();
    const confirm = page.getByRole("alertdialog", { name: "Eliminar esta regra?" });
    await confirm.getByRole("button", { name: "Eliminar regra" }).click();
    await expect(toasts(page).first()).toContainText("Regra eliminada");
    await expect(external).toHaveCount(0);
  });
});

test.describe("settings", () => {
  test("name, logo in the top bar, language and time zone; discard and save", async ({ page }) => {
    await signIn(page, at("rui.almeida"));
    await page.goto("/pt/gestao?separador=definicoes");
    const save = page.getByRole("button", { name: "Guardar definições" });
    await expect(save).toBeDisabled();
    const name = page.getByLabel("Nome da empresa");
    await expect(name).toHaveValue(/^Empresa Exemplo, Lda\./);
    const companyName = await name.inputValue();

    // Discard goes back to what is stored.
    await name.fill("Outro nome");
    await expect(page.getByText("Há alterações por guardar")).toBeVisible();
    await page.getByRole("button", { name: "Descartar" }).click();
    await expect(name).toHaveValue(companyName);
    await expect(save).toBeDisabled();

    // Logo: PNG or SVG only; turned on, it appears in the top bar.
    await page.getByRole("switch", { name: "Mostrar o logótipo da empresa" }).click();
    const file = page.locator('input[type="file"]');
    await file.setInputFiles({
      name: "logo.gif",
      mimeType: "image/gif",
      buffer: Buffer.from("GIF89a"),
    });
    await expect(page.getByText("O ficheiro tem de ser PNG ou SVG.")).toBeVisible();
    await file.setInputFiles({
      name: "logo.svg",
      mimeType: "image/svg+xml",
      buffer: Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="24"><rect width="80" height="24" fill="#2f6b4f"/></svg>',
      ),
    });
    await expect(page.getByRole("button", { name: "Trocar imagem" })).toBeVisible();
    await page.getByRole("combobox", { name: "Fuso horário" }).click();
    await page.getByRole("option", { name: "Açores" }).click();
    await save.click();
    await expect(toasts(page).first()).toContainText("Definições guardadas");
    await expect(page.getByRole("button", { name: "Guardado" })).toBeVisible();
    const logo = page.getByRole("banner").getByRole("img", { name: companyName });
    await expect(logo).toBeVisible();
    await expect
      .poll(() => logo.evaluate((img: HTMLImageElement) => img.naturalWidth))
      .toBeGreaterThan(0);

    await page.reload();
    await expect(page.getByRole("combobox", { name: "Fuso horário" })).toHaveText("Açores");

    // Restore: no logo, turned off and Lisbon.
    await page.getByRole("button", { name: "Remover" }).click();
    await page.getByRole("switch", { name: "Mostrar o logótipo da empresa" }).click();
    await page.getByRole("combobox", { name: "Fuso horário" }).click();
    await page.getByRole("option", { name: "Lisboa" }).click();
    await save.click();
    await expect(page.getByRole("button", { name: "Guardado" })).toBeVisible();
    await expect(logo).toHaveCount(0);
  });
});
