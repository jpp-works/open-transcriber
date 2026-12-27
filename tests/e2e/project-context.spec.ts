import { expect, test, type Page } from "@playwright/test";
import { docx, textPdf } from "../fixtures/documents";
import { E2E_DOMAINS } from "./constants";
import { signIn } from "./helpers";

// The "Project context" panel (documents and brief), on the "contexto" copy of the example company.
// In series: the tests add documents to the Aurora Project. The brief is only written a few seconds
// after the last change (BRIEF_DEBOUNCE_MS): each test waits for several, so it has longer than the
// default 30 s.
test.describe.configure({ mode: "serial", timeout: 120_000 });

const at = (name: string) => `${name}@${E2E_DOMAINS.projectContext}`;
const SHOTS = process.env.CONTEXT_SHOTS_DIR;
const panel = (page: Page) => page.getByRole("dialog", { name: "Contexto do projeto" });

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  for (const width of [1280, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${SHOTS}/${name}-${width}.png`, animations: "disabled" });
  }
  await page.setViewportSize({ width: 1280, height: 900 });
}

test("the admin uploads a 5 MB PDF and a Word file, writes a text and the AI writes the brief", async ({
  page,
}) => {
  await signIn(page, at("rui.almeida"));
  await page.goto("/pt/gestao?separador=projetos");
  await expect(page.getByRole("region", { name: "Dados do projeto" })).toContainText("2026-014");
  await page.getByRole("button", { name: "Contexto do projeto" }).click();
  await expect(panel(page)).toContainText("Ainda não há documentos.");

  // A PDF with text of about 5 MB (many pages of repeated text are not enough: a block of bytes,
  // which PDF ignores, is added at the end).
  const pdf = await textPdf();
  const padded = new Uint8Array(5 * 1024 * 1024);
  padded.set(pdf);
  await panel(page)
    .getByTestId("context-file")
    .setInputFiles({
      name: "Âmbito do projeto.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from(padded),
    });
  await expect(panel(page).getByText("Âmbito do projeto.pdf", { exact: true })).toBeVisible({
    timeout: 20_000,
  });

  await panel(page)
    .getByTestId("context-file")
    .setInputFiles({
      name: "Equipa.docx",
      mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      buffer: Buffer.from(
        await docx(["Ana Costa: técnica do laboratório.", "Norbio: fornecedor."]),
      ),
    });
  await expect(panel(page).getByText("Equipa.docx", { exact: true })).toBeVisible({
    timeout: 20_000,
  });

  await panel(page).getByRole("button", { name: "Escrever texto" }).click();
  await panel(page).getByLabel("Título").fill("Siglas");
  await panel(page).getByLabel("Texto").fill("CI: química clínica.");
  await panel(page).getByRole("button", { name: "Guardar", exact: true }).click();
  await expect(panel(page).getByText("Siglas", { exact: true })).toBeVisible();

  // The (simulated) AI writes the brief with the three documents.
  await expect(panel(page).getByTestId("context-brief")).toContainText("Equipa.docx", {
    timeout: 30_000,
  });
  await expect(panel(page).getByTestId("context-brief")).toContainText("Siglas", {
    timeout: 30_000,
  });
  await expect(panel(page).getByText("A preparar a cábula…")).toHaveCount(0);
  await expect(panel(page)).toContainText("Versão");
  await expect(panel(page)).toContainText("pela IA");
  await shot(page, "01-gestao-painel");
});

test("rejects a file that is neither PDF nor Word, with the message", async ({ page }) => {
  await signIn(page, at("rui.almeida"));
  await page.goto("/pt/gestao?separador=projetos");
  await expect(page.getByRole("region", { name: "Dados do projeto" })).toContainText("2026-014");
  await page.getByRole("button", { name: "Contexto do projeto" }).click();
  await panel(page)
    .getByTestId("context-file")
    .setInputFiles({
      name: "falso.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from("isto não é um PDF"),
    });
  await expect(page.getByText(/Só PDF ou Word/)).toBeVisible();

  // Above 10 MB the route rejects without storing anything.
  const href = await panel(page)
    .getByRole("link", { name: /Descarregar/ })
    .first()
    .getAttribute("href");
  const projectId = href!.split("/")[3];
  const big = await page.request.post(`/api/projects/${projectId}/documents`, {
    headers: { origin: new URL(page.url()).origin },
    multipart: {
      file: {
        name: "grande.pdf",
        mimeType: "application/pdf",
        buffer: Buffer.alloc(11 * 1024 * 1024),
      },
    },
  });
  expect(big.status()).toBe(413);
});

test("the PM opens the context in their project's History, archives and restores, and edits the brief", async ({
  page,
}) => {
  await signIn(page, at("marta.silva"));
  await page.goto("/pt/historico?projeto=2026-014");
  await page.getByRole("button", { name: "Contexto do projeto" }).click();
  await expect(panel(page).getByText("Equipa.docx", { exact: true })).toBeVisible();

  const equipa = panel(page).getByRole("listitem").filter({ hasText: "Equipa.docx" });
  await equipa.getByRole("button", { name: "Arquivar" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Arquivar" }).click();
  await expect(panel(page).getByRole("button", { name: "Ver arquivados (1)" })).toBeVisible();
  await expect(panel(page).getByTestId("context-brief")).not.toContainText("Equipa.docx", {
    timeout: 30_000,
  });
  await panel(page).getByRole("button", { name: "Ver arquivados (1)" }).click();
  await panel(page).getByRole("button", { name: "Repor" }).click();
  await expect(panel(page).getByTestId("context-brief")).toContainText("Equipa.docx", {
    timeout: 30_000,
  });

  await panel(page).getByRole("button", { name: "Editar" }).click();
  await panel(page).locator("#context-brief-text").fill("Cábula corrigida pela Marta.");
  await panel(page).getByRole("button", { name: "Guardar versão" }).click();
  await expect(panel(page).getByTestId("context-brief")).toHaveText("Cábula corrigida pela Marta.");
  await expect(panel(page)).toContainText("editada por Marta Silva");
  await panel(page)
    .getByRole("button", { name: /Versões anteriores/ })
    .click();
  await shot(page, "02-historico-pm");

  // With a hand-edited brief, writing a document warns first.
  await panel(page).getByRole("button", { name: "Escrever texto" }).click();
  await expect(page.getByRole("alertdialog")).toContainText("editada à mão");
  await shot(page, "03-aviso-edicao");
  await page.getByRole("alertdialog").getByRole("button", { name: "Cancelar" }).click();
});

test("the user and another project's PM do not see the button", async ({ page }) => {
  await signIn(page, at("joana.faria"));
  await page.goto("/pt/historico?projeto=2026-014");
  await expect(page.getByRole("combobox", { name: "Todos os projetos" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Contexto do projeto" })).toHaveCount(0);
  const response = await page.request.post(`/api/projects/qualquer/documents`, {
    headers: { origin: new URL(page.url()).origin },
    multipart: { file: { name: "a.pdf", mimeType: "application/pdf", buffer: Buffer.from("x") } },
  });
  expect(response.status()).toBe(404);
});

test("requests from another site are rejected", async ({ page }) => {
  await signIn(page, at("sofia.rocha"));
  const response = await page.request.post(`/api/projects/qualquer/documents`, {
    headers: { origin: "https://outro-site.example" },
    multipart: { file: { name: "a.pdf", mimeType: "application/pdf", buffer: Buffer.from("x") } },
  });
  expect(response.status()).toBe(403);
});

test("project chosen after the summary: generate again with the brief and apply the project's sharing", async ({
  page,
}) => {
  await signIn(page, at("rui.almeida"));
  // A rule for the Aurora Project (the team, by default).
  await page.goto("/pt/gestao?separador=partilha");
  await page.getByRole("button", { name: "Nova regra" }).click();
  const sheet = page.getByRole("dialog", { name: "Nova regra" });
  await sheet.getByRole("button", { name: "Guardar regra" }).click();
  await expect(page.getByRole("region", { name: "Reuniões de Projeto Aurora" })).toBeVisible();

  // A meeting without a project, already summarised (the simulated Recall.ai records, transcribes
  // and summarises).
  await page.goto("/pt/agenda");
  await page
    .getByLabel("Enviar assistente para uma reunião agora")
    .fill("https://teams.microsoft.com/l/meetup-join/19%3ameeting_contexto%40thread.v2/0");
  await page.getByRole("button", { name: "Enviar assistente" }).click();
  // The example company already has notifications: wait for this meeting's.
  const ready = page
    .locator('[aria-labelledby="notifications-title"] ul button')
    .filter({ hasText: "Resumo pronto: Revisão de proposta" })
    .first();
  await expect(async () => {
    await page.reload();
    await page.getByRole("button", { name: /^Notificações/ }).click();
    await expect(ready).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 60_000 });
  await ready.click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Revisão de proposta");
  await page.getByRole("button", { name: "Mudar o projeto" }).click();
  await page.getByRole("menuitemradio", { name: /Projeto Aurora/ }).click();

  const question = page.getByRole("alertdialog");
  await expect(question).toContainText("Gerar o resumo de novo com o contexto do projeto?");
  await shot(page, "04-pergunta-gerar");
  await question.getByRole("button", { name: "Gerar de novo" }).click();

  await expect(question).toContainText("Aplicar a partilha automática deste projeto?");
  await expect(question).toContainText(/a \d+ colegas? e, por email, a/);
  await shot(page, "05-pergunta-partilha");
  await question.getByRole("button", { name: "Partilhar" }).click();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(page.getByText(/^Partilhada com \d+ colegas?/)).toBeVisible();

  // The new version arrives (simulated AI) without changing the title.
  await expect(async () => {
    await page.reload();
    await expect(page.getByRole("button", { name: "Versões (2)" })).toBeVisible({
      timeout: 2000,
    });
  }).toPass({ timeout: 30_000 });
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Revisão de proposta");
});
