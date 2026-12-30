import { expect, test, type Page } from "@playwright/test";
import { FLASH_COOKIE, flashCookieValue, type Flash } from "@/lib/flash";
import { E2E_DOMAINS } from "./constants";
import { signIn, signOut } from "./helpers";

// Admin › Assistant and integrations, "My calendar" and the weekly grid, with the simulated
// Recall.ai (calendars with example events; nothing goes out). In series: the admin enables
// Microsoft and the person connects their calendar.
test.describe.configure({ mode: "serial" });
// The whole grid fits on the screen (desktop).
test.use({ viewport: { width: 1440, height: 1400 } });

const at = (name: string) => `${name}@${E2E_DOMAINS.calendar}`;
const toasts = (page: Page) => page.locator("[data-sonner-toast]");
const events = (page: Page, title: string) =>
  page.getByTestId("agenda-event").filter({ hasText: title });

test("the admin changes the assistant and enables the Microsoft calendars and the assistant account", async ({
  page,
}) => {
  await signIn(page, at("rui.almeida"));
  await page.goto("/pt/gestao?separador=assistente");
  await expect(page.getByRole("link", { name: "Assistente e integrações" })).toHaveAttribute(
    "aria-current",
    "page",
  );

  const bot = page.getByRole("region", { name: "Assistente nas reuniões" });
  await expect(bot.getByLabel("Nome do assistente")).toHaveValue(/^Notas · /);
  await bot.getByLabel("Nome do assistente").fill("Atas · Exemplo");
  await bot.getByLabel("Tempo máximo na sala de espera").click();
  await page.getByRole("option", { name: "5 min", exact: true }).click();
  await bot.getByRole("button", { name: "Guardar alterações" }).click();
  await expect(
    toasts(page).filter({ hasText: "Definições do assistente guardadas" }),
  ).toBeVisible();

  const summary = page.getByRole("region", { name: "Instruções para os resumos" });
  await summary.getByLabel("Instruções gerais").fill("Destaca prazos e responsáveis.");
  await summary.getByLabel("Pontos em aberto").uncheck();
  await summary.getByRole("button", { name: "Guardar alterações" }).click();
  await expect(toasts(page).filter({ hasText: "Instruções guardadas" })).toBeVisible();

  const calendars = page.getByRole("region", { name: "Calendários" });
  const microsoft = calendars.getByRole("listitem").filter({ hasText: "Microsoft 365 · Outlook" });
  await expect(microsoft).toContainText("Não ligado");
  await microsoft.getByRole("button", { name: "Ligar", exact: true }).click();
  await expect(microsoft).toContainText("Ligado · 0 pessoas");

  const invite = page.getByRole("region", { name: "Convidar o assistente por email" });
  await invite.getByRole("button", { name: "Ligar conta" }).click();
  await page
    .getByRole("dialog", { name: "Alterar a conta do assistente" })
    .getByRole("button", { name: /Microsoft 365/ })
    .click();
  await expect(toasts(page).filter({ hasText: "Conta do assistente ligada" })).toBeVisible();
  await expect(invite.getByLabel("Endereço do assistente")).toHaveValue(
    `assistente@${E2E_DOMAINS.calendar}`,
  );

  // After reloading, everything stays as saved.
  await page.reload();
  await expect(page.getByLabel("Nome do assistente")).toHaveValue("Atas · Exemplo");
  await expect(page.getByLabel("Pontos em aberto")).not.toBeChecked();
  await signOut(page);
});

test("the person connects their calendar; the grid shows the events with the assistant scheduled", async ({
  page,
}) => {
  await signIn(page, at("joana.faria"));
  await page.getByRole("button", { name: "Perfil" }).click();
  await page.getByRole("button", { name: "O meu calendário" }).click();
  const sheet = page.getByRole("dialog", { name: "O meu calendário" });
  await sheet.getByRole("button", { name: "Ligar Microsoft 365 · Outlook" }).click();
  await expect(toasts(page).filter({ hasText: "Calendário ligado" })).toBeVisible();

  // In the following week everything is still to happen.
  await page.getByRole("link", { name: "Semana seguinte" }).click();
  await expect(page).toHaveURL(/\/pt\/agenda\?semana=\d{4}-\d{2}-\d{2}$/);
  await expect(events(page, "Daily — Projeto Aurora")).toHaveCount(5);
  await expect(events(page, "Daily — Projeto Aurora").first()).toHaveAttribute(
    "data-state",
    "scheduled",
  );
  // Without a meeting link: no assistant and no button.
  await expect(events(page, "Almoço de equipa")).toHaveAttribute("data-state", "none");
  await expect(events(page, "Almoço de equipa").getByRole("button")).toHaveCount(0);
  // The legend is there.
  await expect(page.getByText("Assistente agendado", { exact: true })).toBeVisible();
});

test("cancelling the assistant on an event and sending it again", async ({ page }) => {
  await signIn(page, at("joana.faria"));
  await page.getByRole("link", { name: "Semana seguinte" }).click();
  // Waits for the following week's grid (this week's also has the retrospective).
  await expect(page).toHaveURL(/semana=/);
  await expect(page.getByTestId("agenda-event").first()).toBeVisible();
  const retro = events(page, "Retrospetiva da equipa");
  await expect(retro).toHaveAttribute("data-state", "scheduled");
  await retro.click();
  // Whoever scheduled it also opens the meeting from here.
  await expect(page.getByRole("link", { name: "Abrir a reunião" })).toBeVisible();
  await page.getByRole("button", { name: "Cancelar assistente" }).click();
  await expect(page.getByRole("alertdialog")).toContainText(
    "Cancelar o assistente de «Retrospetiva da equipa»?",
  );
  await page.getByRole("alertdialog").getByRole("button", { name: "Cancelar assistente" }).click();
  await expect(toasts(page).filter({ hasText: "Assistente cancelado" })).toBeVisible();
  await expect(retro).toHaveAttribute("data-state", "none");

  await retro.getByRole("button", { name: "Enviar assistente" }).click();
  await expect(toasts(page).filter({ hasText: "Assistente agendado" })).toContainText(
    "«Retrospetiva da equipa»: o assistente entra às 15:00.",
  );
  await expect(retro).toHaveAttribute("data-state", "scheduled");
});

test("choosing the project of a scheduled event: it is stored and the meeting opens with it", async ({
  page,
}) => {
  await signIn(page, at("joana.faria"));
  await page.getByRole("link", { name: "Semana seguinte" }).click();
  await expect(page).toHaveURL(/semana=/);
  const event = events(page, "Ponto de situação semanal").first();
  await expect(event).toHaveAttribute("data-state", "scheduled");
  await event.click();
  const popover = page.getByRole("dialog").filter({ hasText: "Ponto de situação semanal" });
  const project = popover.getByRole("combobox", { name: "Projeto" });
  await expect(project).toHaveText("Sem projeto");
  await expect(popover).toContainText("Sem projeto, o resumo não usa o contexto do projeto.");
  await project.click();
  await page.getByRole("option", { name: /Projeto Aurora/ }).click();
  await expect(toasts(page).filter({ hasText: "Projeto atualizado" })).toBeVisible();
  // The window stays open, already with the project.
  await expect(project).toHaveText("2026-014 Projeto Aurora");
  await expect(popover).not.toContainText("Sem projeto, o resumo");

  await page.reload();
  await event.click();
  await expect(project).toHaveText("2026-014 Projeto Aurora");
  await popover.getByRole("link", { name: "Abrir a reunião" }).click();
  await expect(page.getByRole("link", { name: "Projeto Aurora" })).toBeVisible();
});

test("when choosing the project, says who gets to see the meeting and what auto-sharing sends", async ({
  page,
  browser,
}) => {
  test.setTimeout(60_000);
  const MANAGER = "Quem é project manager deste projeto pode ver, editar e partilhar a reunião.";
  const SHARING =
    "Quando o resumo ficar pronto, a partilha automática deste projeto pode enviar a reunião a " +
    "colegas e, por email, a participantes de fora da empresa. Pode incluir a transcrição completa.";

  // The admin creates a rule just for the Aurora Project.
  const admin = await browser.newPage();
  await signIn(admin, at("rui.almeida"));
  await admin.goto("/pt/gestao?separador=partilha");
  await admin.getByRole("button", { name: "Nova regra" }).click();
  const sheet = admin.getByRole("dialog", { name: "Nova regra" });
  await sheet.getByLabel("Participantes externos, por email").click();
  await sheet.getByLabel("Transcrição completa").click();
  await sheet.getByRole("button", { name: "Guardar regra" }).click();
  await expect(toasts(admin).first()).toContainText("Regra criada");

  // When sending by link: changes with the project.
  await signIn(page, at("joana.faria"));
  const form = page.locator("form").filter({ hasText: "Enviar assistente" });
  const project = form.getByRole("combobox", { name: "Projeto" });
  const pick = async (name: RegExp | string) => {
    await project.click();
    await page.getByRole("option", { name }).click();
  };
  const link = form.getByLabel("Enviar assistente para uma reunião agora");
  const width = (await link.boundingBox())!.width;
  await pick(/Projeto Aurora/);
  await expect(project).toHaveAccessibleDescription(`${MANAGER} ${SHARING}`);
  // The text does not squeeze the link field.
  expect((await link.boundingBox())!.width).toBe(width);
  await pick(/Portal de clientes/);
  await expect(project).toHaveAccessibleDescription(MANAGER);
  await pick("Sem projeto");
  await expect(project).toHaveAccessibleDescription(/^Sem projeto, o resumo/);

  // In the event window, which already has the Aurora Project (previous test).
  await page.getByRole("link", { name: "Semana seguinte" }).click();
  await expect(page).toHaveURL(/semana=/);
  await events(page, "Ponto de situação semanal").first().click();
  const popover = page.getByRole("dialog").filter({ hasText: "Ponto de situação semanal" });
  await expect(popover).toContainText(`${MANAGER} ${SHARING}`);

  // On the meeting page, at the top of the menu, before choosing.
  await popover.getByRole("link", { name: "Abrir a reunião" }).click();
  await page.getByRole("button", { name: "Mudar o projeto" }).click();
  await expect(page.getByRole("menu")).toContainText(
    "O project manager do projeto que escolheres pode ver, editar e partilhar a reunião. " +
      "Quando o resumo ficar pronto, a partilha automática desse projeto pode enviar a reunião a " +
      "colegas e para fora da empresa, e pode incluir a transcrição.",
  );

  // Clean-up: the rule goes.
  await admin
    .getByRole("region", { name: "Reuniões de Projeto Aurora" })
    .getByRole("button", { name: "Editar" })
    .click();
  await admin.getByRole("button", { name: "Eliminar regra" }).click();
  await admin.getByRole("alertdialog").getByRole("button", { name: "Eliminar regra" }).click();
  await expect(toasts(admin).first()).toContainText("Regra eliminada");
  await admin.close();
});

test("the week is chosen in the date picker and Today goes back to the current week", async ({
  page,
}) => {
  await signIn(page, at("joana.faria"));
  await page.getByRole("button", { name: "Escolher data" }).click();
  await expect(page.getByText("Escolhe um dia para ir para essa semana.")).toBeVisible();
  await page.getByRole("button", { name: "Mês seguinte" }).click();
  await page.getByRole("link", { name: /^15 / }).click();
  await expect(page).toHaveURL(/semana=\d{4}-\d{2}-\d{2}/);
  await page.getByRole("link", { name: "Hoje" }).click();
  await expect(page.getByRole("link", { name: "Semana anterior" })).toBeVisible();
});

// Return from Microsoft or Google (real OAuth): the callback leaves the notice in a short-lived
// cookie (server/calendars/oauth-return.ts). The simulated Recall.ai has no OAuth, so the same
// cookie is set here and the screen the callback returns to is opened.
async function backFromOAuth(page: Page, path: string, flash: Flash) {
  await page
    .context()
    .addCookies([
      { name: FLASH_COOKIE, value: flashCookieValue(flash), url: new URL(page.url()).origin },
    ]);
  await page.goto(path);
}
const flashCookie = async (page: Page) =>
  (await page.context().cookies()).find((c) => c.name === FLASH_COOKIE);

test.describe("notice after returning from Microsoft or Google", () => {
  test("after connecting the assistant account, Admin shows «Conta do assistente ligada» and the notice is cleared", async ({
    page,
  }) => {
    await signIn(page, at("rui.almeida"));
    await backFromOAuth(page, "/pt/gestao?separador=assistente", {
      kind: "calendar",
      target: "invites",
      ok: true,
    });
    await expect(toasts(page).filter({ hasText: "Conta do assistente ligada" })).toBeVisible();
    await expect.poll(() => flashCookie(page)).toBeUndefined();
  });

  test("if connecting the assistant account fails, Admin says «Não foi possível ligar a conta do assistente»", async ({
    page,
  }) => {
    await signIn(page, at("rui.almeida"));
    await backFromOAuth(page, "/pt/gestao?separador=assistente", {
      kind: "calendar",
      target: "invites",
      ok: false,
    });
    await expect(
      toasts(page).filter({ hasText: "Não foi possível ligar a conta do assistente" }),
    ).toBeVisible();
  });

  test("after connecting the personal calendar, the Calendar shows «Calendário ligado»; on failure, «Não foi possível ligar o calendário»", async ({
    page,
  }) => {
    await signIn(page, at("joana.faria"));
    await backFromOAuth(page, "/pt/agenda", { kind: "calendar", target: "personal", ok: true });
    await expect(toasts(page).filter({ hasText: "Calendário ligado" })).toBeVisible();
    await backFromOAuth(page, "/pt/agenda", { kind: "calendar", target: "personal", ok: false });
    await expect(
      toasts(page).filter({ hasText: "Não foi possível ligar o calendário" }),
    ).toContainText("Tenta de novo dentro de momentos.");
  });

  test("in English, says «Assistant account connected»", async ({ page }) => {
    await signIn(page, at("rui.almeida"));
    await backFromOAuth(page, "/en/management?separador=assistente", {
      kind: "calendar",
      target: "invites",
      ok: true,
    });
    await expect(toasts(page).filter({ hasText: "Assistant account connected" })).toBeVisible();
  });
});
