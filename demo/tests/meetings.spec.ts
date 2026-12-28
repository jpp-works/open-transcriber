import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import PizZip from "pizzip";
import { getDocumentProxy, extractText } from "unpdf";
import {
  openDemo,
  openReview,
  openTab,
  recording,
  removeAssistant,
  sendAssistant,
  toasts,
} from "./helpers";

// The main journey: the simulated assistant, the calendars, the summaries, the search and the files.

test("the assistant records, and the summary, the tasks and the search follow", async ({
  page,
}) => {
  await openDemo(page);
  await sendAssistant(page, "demo-gravar");
  await expect(recording(page).getByLabel("Tempo de gravação")).toHaveText(/^\d\d:\d\d$/);
  await removeAssistant(page);
  await expect(recording(page)).toHaveCount(0, { timeout: 20_000 });
  await openTab(page, "Histórico");
  const first = page.getByTestId("history-meeting").first();
  await expect(async () => {
    await page.getByRole("button", { name: "Minhas" }).click();
    await page.getByRole("button", { name: "Todas" }).click();
    await expect(first).toContainText("10:0");
    await expect(first).toContainText("Pronto", { timeout: 2000 });
  }).toPass({ timeout: 30_000 });
  await first.click();
  await expect(page.getByText(/Reunião entre Marta Silva e Carla Nunes/)).toBeVisible();
});

test("editing a summary while the assistant records loses nothing", async ({ page }) => {
  await openDemo(page);
  await sendAssistant(page, "demo-editar");
  await openReview(page);
  await page.getByRole("button", { name: "Editar" }).first().click();
  const text = "Texto escrito durante a gravação.";
  await page.getByRole("textbox", { name: "Resumo" }).fill(text);
  // The assistant changes state in the meantime.
  await page.waitForTimeout(4000);
  await expect(page.getByRole("textbox", { name: "Resumo" })).toHaveValue(text);
  await page.getByRole("button", { name: "Guardar alterações" }).click();
  await expect(page.getByRole("button", { name: "Versões (3)" })).toBeVisible();
  await expect(page.getByText(text)).toBeVisible();
  await openTab(page, "Agenda");
  await expect(recording(page)).toBeVisible();
});

test("the calendar does not repeat meetings", async ({ page }) => {
  await openDemo(page);
  // The day (its column), the title and the time. Two events at the same time stand side by side, so
  // their own position does not tell a repeated one.
  const seen = await page.getByTestId("agenda-event").evaluateAll((events) =>
    events.map((event) => {
      const column = (event as HTMLElement).offsetParent!.getBoundingClientRect().x;
      const [, titleAndTime] = /^(.*) · [^·]+$/.exec(event.getAttribute("title")!)!;
      return `${column} ${titleAndTime}`;
    }),
  );
  expect(seen.length).toBeGreaterThan(8);
  expect(new Set(seen).size).toBe(seen.length);
});

test("the assistant of a calendar event is cancelled and sent again", async ({ page }) => {
  await openDemo(page);
  await page.getByRole("link", { name: "Semana seguinte" }).click();
  await expect(page.getByText("7 – 11 dez 2026")).toBeVisible();
  const event = page.getByTestId("agenda-event").filter({ hasText: "Retrospetiva da equipa" });
  await event.click();
  await page.getByRole("button", { name: "Cancelar assistente" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Cancelar assistente" }).click();
  await event.getByRole("button", { name: "Enviar assistente" }).click();
  await expect(event.getByRole("button", { name: "Enviar assistente" })).toHaveCount(0);
  await expect(toasts(page).filter({ hasText: "Não foi possível" })).toHaveCount(0);
});

test("the search finds the word with and without accents", async ({ page }) => {
  await openDemo(page);
  await openTab(page, "Histórico");
  for (const word of ["FORMACAO", "formação"]) {
    await page.getByLabel("Pesquisar").fill(word);
    await expect(page.getByTestId("history-hit").first().locator("mark").first()).toHaveText(
      /formação/i,
    );
    await page.getByLabel("Pesquisar").fill("");
    await expect(page.getByTestId("history-hit")).toHaveCount(0);
  }
});

test("new accounts are refused, and a person can be deactivated", async ({ page }) => {
  await openDemo(page);
  await openTab(page, "Gestão");
  await page.getByRole("button", { name: "Novo utilizador" }).click();
  const sheet = page.getByRole("dialog", { name: "Novo utilizador" });
  await sheet.getByLabel("Nome").fill("Visitante Curioso");
  await sheet.getByLabel("Email").fill("visitante@exemplo.test");
  await sheet.getByRole("button", { name: "Enviar convite" }).click();
  await expect(sheet.getByRole("alert")).toHaveText(
    "Na demonstração não é possível criar contas nem enviar emails.",
  );
  await page.keyboard.press("Escape");
  await page
    .getByRole("row")
    .filter({ hasText: "Tiago Moreira" })
    .getByRole("button", { name: "Editar" })
    .click();
  const person = page.getByRole("dialog");
  await person.getByRole("switch").click();
  await person.getByRole("button", { name: /^Guardar/ }).click();
  await expect(page.getByRole("row").filter({ hasText: "Tiago Moreira" })).toHaveCount(0);
});

/** Exports from the open meeting and returns the file. */
async function exported(page: Page, format: string) {
  const menu = page.getByRole("dialog", { name: "Exportar" });
  if (!(await menu.isVisible())) await page.getByRole("button", { name: "Exportar" }).click();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    menu.getByRole("button", { name: format }).click(),
  ]);
  // The menu closes by itself; the next export opens it again.
  await expect(menu).toBeHidden();
  return { name: download.suggestedFilename(), bytes: readFileSync(await download.path()) };
}

const pdfText = async (bytes: Buffer) =>
  (await extractText(await getDocumentProxy(new Uint8Array(bytes)), { mergePages: true })).text;
const wordText = (bytes: Buffer) =>
  new PizZip(bytes)
    .file("word/document.xml")!
    .asText()
    .replace(/<[^>]+>/g, "");

test("exports PDF, Word and Markdown, with and without the transcript", async ({ page }) => {
  await openDemo(page);
  await openReview(page);
  const decision = "orçamento separado";
  const read = { ".pdf": pdfText, ".docx": wordText, ".md": (b: Buffer) => b.toString("utf8") };
  const sizes: Record<string, number> = {};
  for (const transcript of [false, true]) {
    for (const extension of [".pdf", ".docx", ".md"] as const) {
      if (!(await page.getByRole("dialog", { name: "Exportar" }).isVisible()))
        await page.getByRole("button", { name: "Exportar" }).click();
      const box = page.getByRole("checkbox", { name: /transcrição/i });
      if ((await box.isChecked()) !== transcript) await box.click();
      const { name, bytes } = await exported(page, extension);
      expect(name.endsWith(extension)).toBe(true);
      const text = (await read[extension](bytes)).replace(/\s+/g, " ");
      expect(text).toContain("cliente Norte");
      expect(text).toContain(decision);
      if (transcript) expect(text.length).toBeGreaterThan(sizes[extension]!);
      sizes[extension] = text.length;
    }
  }
});

test.describe("browser in English", () => {
  test.use({ locale: "en-GB" });
  test("the files come in English from the start", async ({ page }) => {
    await page.goto("en/history");
    await page
      .getByTestId("history-meeting")
      .filter({ hasText: "cliente Norte" })
      .first()
      .click({ timeout: 40_000 });
    await page.getByRole("button", { name: "Export" }).click();
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("dialog", { name: "Export" }).getByRole("button", { name: ".md" }).click(),
    ]);
    const text = readFileSync(await download.path(), "utf8");
    expect(text).toContain("Participants");
    expect(text).toContain("Mon, 30 Nov 2026");
    expect(text).not.toContain("Participantes");
  });
});

test("downloads the example minutes template, without leaving the page", async ({ page }) => {
  await openDemo(page);
  await openTab(page, "Gestão");
  await page.getByRole("link", { name: "Projetos", exact: true }).click();
  await page
    .getByRole("button", { name: /contexto/i })
    .first()
    .click();
  const link = page.locator('a[href="/api/minutes-template/example"]');
  const [download] = await Promise.all([page.waitForEvent("download"), link.click()]);
  expect(download.suggestedFilename()).toMatch(/\.docx$/);
  expect(wordText(readFileSync(await download.path()))).toContain("{decisoes}");
  await expect(page).toHaveURL(/\/open-transcriber\/pt\/gestao/);
});
