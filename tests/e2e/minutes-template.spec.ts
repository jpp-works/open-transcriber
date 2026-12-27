import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { textOf } from "../fixtures/templates";
import { E2E_DOMAINS } from "./constants";
import { signIn } from "./helpers";

// Minutes template per project, on its own copy of the example company: download the example,
// upload it to the Aurora Project, export one of the project's meetings with it and remove it. In
// series: the tests share the project's template.
test.describe.configure({ mode: "serial", timeout: 120_000 });

const at = (name: string) => `${name}@${E2E_DOMAINS.minutesTemplate}`;
const SHOTS = process.env.TEMPLATE_SHOTS_DIR;
const panel = (page: Page) => page.getByRole("dialog", { name: "Contexto do projeto" });
const section = (page: Page) => panel(page).getByRole("region", { name: "Modelo de ata" });

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  for (const width of [1280, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${SHOTS}/${name}-${width}.png`, animations: "disabled" });
  }
  await page.setViewportSize({ width: 1280, height: 900 });
}

async function openPanel(page: Page) {
  await page.goto("/pt/gestao?separador=projetos");
  await expect(page.getByRole("region", { name: "Dados do projeto" })).toContainText("2026-014");
  await page.getByRole("button", { name: "Contexto do projeto" }).click();
  await expect(section(page)).toBeVisible();
}

test("the admin downloads the example and uploads it as the project's template", async ({
  page,
}) => {
  await signIn(page, at("rui.almeida"));
  await openPanel(page);
  await expect(section(page)).toContainText("Ainda não há modelo de ata.");
  await shot(page, "01-sem-modelo");

  const download = page.waitForEvent("download");
  await section(page).getByRole("link", { name: "Descarregar modelo de exemplo" }).click();
  const example = await download;
  expect(example.suggestedFilename()).toBe("modelo-ata.docx");
  const bytes = await readFile((await example.path())!);
  expect(textOf(new Uint8Array(bytes))).toContain("{{resumo}}");

  await section(page).getByTestId("template-file").setInputFiles({
    name: "Ata Aurora.docx",
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    buffer: bytes,
  });
  await expect(section(page).getByText("Ata Aurora.docx", { exact: true })).toBeVisible({
    timeout: 20_000,
  });
  await expect(section(page).getByRole("button", { name: "Substituir" })).toBeVisible();
  await shot(page, "02-com-modelo");
});

test("a template without fields is rejected, with the message", async ({ page }) => {
  await signIn(page, at("marta.silva"));
  await page.goto("/pt/historico?projeto=2026-014");
  await page.getByRole("button", { name: "Contexto do projeto" }).click();
  const { templateDocx } = await import("../fixtures/templates");
  await section(page)
    .getByTestId("template-file")
    .setInputFiles({
      name: "Sem campos.docx",
      mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      buffer: Buffer.from(await templateDocx(["Ata da reunião"])),
    });
  await expect(page.getByText(/Este modelo não tem nenhum campo, como \{\{resumo\}\}/)).toBeVisible(
    {
      timeout: 20_000,
    },
  );
  await shot(page, "03-recusado");
  // The previous template stays.
  await expect(section(page).getByText("Ata Aurora.docx", { exact: true })).toBeVisible();
});

test("a meeting of the project exports as «Word (modelo da ata)», with the summary inside", async ({
  page,
}) => {
  await signIn(page, at("rui.almeida"));
  // A summarised meeting (simulated Recall.ai and AI), moved to the Aurora Project.
  await page.goto("/pt/agenda");
  await page
    .getByLabel("Enviar assistente para uma reunião agora")
    .fill("https://teams.microsoft.com/l/meetup-join/19%3ameeting_ata%40thread.v2/0");
  await page.getByRole("button", { name: "Enviar assistente" }).click();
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

  // Without a project, the template line does not appear.
  await page.getByRole("button", { name: "Exportar" }).click();
  await expect(page.getByRole("button", { name: /Word \(modelo da ata\)/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Exportar" })).toHaveCount(0);

  await page.getByRole("button", { name: "Mudar o projeto" }).click();
  await page.getByRole("menuitemradio", { name: /Projeto Aurora/ }).click();
  // If the app asks what to do with the existing summary, leave it as it is.
  const question = page.getByRole("alertdialog");
  if (await question.isVisible({ timeout: 3000 }).catch(() => false)) {
    await question.getByRole("button", { name: "Agora não" }).click();
  }
  await expect(page.getByText("Sem projeto", { exact: true })).toHaveCount(0);
  await page.reload();

  await page.getByRole("button", { name: "Exportar" }).click();
  await shot(page, "04-exportar");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: /Word \(modelo da ata\)/ }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/revisao-de-proposta\.docx$/);
  const text = textOf(new Uint8Array(await readFile((await file.path())!)));
  expect(text).toContain("Ata de reunião");
  expect(text).toContain("Revisão de proposta");
  expect(text).toContain("2026-014 · Projeto Aurora");
  expect(text).not.toContain("{{resumo}}");
  expect(text).not.toContain("{{tarefas}}");
});

test("the PM removes the template, with confirmation", async ({ page }) => {
  await signIn(page, at("marta.silva"));
  await page.goto("/pt/historico?projeto=2026-014");
  await page.getByRole("button", { name: "Contexto do projeto" }).click();
  await section(page).getByRole("button", { name: "Remover" }).click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText("As atas deste projeto voltam ao Word normal.");
  await shot(page, "05-remover");
  await confirm.getByRole("button", { name: "Remover" }).click();
  await expect(section(page)).toContainText("Ainda não há modelo de ata.");
});

test("the user cannot download the template; requests from another site are rejected", async ({
  page,
}) => {
  await signIn(page, at("joana.faria"));
  const response = await page.request.post(`/api/projects/qualquer/template`, {
    headers: { origin: "https://outro-site.example" },
    multipart: {
      file: { name: "a.docx", mimeType: "application/octet-stream", buffer: Buffer.from("x") },
    },
  });
  expect(response.status()).toBe(403);
  expect((await page.request.get(`/api/projects/qualquer/template`)).status()).toBe(404);
});
