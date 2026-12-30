import { expect, test, type Page } from "@playwright/test";
import { E2E_DOMAINS } from "./constants";
import { signIn, signOut } from "./helpers";

// The meeting, with the simulated Recall.ai and Claude. Joana sends the assistant; at the end the
// summary is ready, "Summary ready" reaches the bell and the meeting opens with the summary,
// decisions, transcript and tasks. In series: the following tests use the first one's meeting.
test.describe.configure({ mode: "serial" });

const at = (name: string) => `${name}@${E2E_DOMAINS.meeting}`;
const toasts = (page: Page) => page.locator("[data-sonner-toast]");
const tasks = (page: Page) => page.getByTestId("meeting-task");
let meetingUrl = "";

test("summary ready: notification, summary, decisions and transcript", async ({ page }) => {
  test.setTimeout(90_000);
  await signIn(page, at("joana.faria"));
  await page
    .getByLabel("Enviar assistente para uma reunião agora")
    .fill("https://teams.microsoft.com/l/meetup-join/19%3ameeting_resumo%40thread.v2/0");
  await page.getByRole("button", { name: "Enviar assistente" }).click();
  await expect(toasts(page).first()).toContainText("Assistente enviado");

  // Records 12 s, leaves, transcribes and summarises: "Summary ready" reaches the bell.
  const bellButton = page.getByRole("button", { name: /^Notificações, \d+ por ler$/ });
  await expect(async () => {
    await page.reload();
    await expect(bellButton).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 60_000 });
  await bellButton.click();
  const bell = page.locator('[aria-labelledby="notifications-title"] ul button');
  await expect(bell.first()).toContainText("Resumo pronto: Revisão de proposta");
  await bell.first().click();
  await expect(page).toHaveURL(/\/pt\/reunioes\/[\w-]+$/);
  meetingUrl = page.url();

  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Revisão de proposta");
  // The status, next to the title (the Calendar legend also says "Pronto").
  await expect(
    page
      .getByRole("heading", { level: 1 })
      .locator("xpath=..")
      .getByText("Pronto", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Gerado com as instruções da empresa")).toBeVisible();
  await expect(page.getByText(/Reunião entre Marta Silva e Carla Nunes/)).toBeVisible();

  // Participants: whoever sent the assistant is marked.
  const people = page.getByRole("region", { name: "Participantes" });
  await expect(people).toContainText("Joana Faria");
  await expect(people).toContainText("Enviou o assistente");
  await expect(people).toContainText("Carla Nunes");

  // Decisions with speaker and minute; the minute opens the transcript at that utterance.
  const decisions = page.getByRole("listitem").filter({ hasText: "Sim, fica separada." });
  await expect(decisions.first()).toContainText("Marta Silva · 00:00:30");
  await page.getByRole("button", { name: "Ver na transcrição, 00:00:30" }).click();
  await expect(page.getByRole("tab", { name: "Transcrição" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.getByText("Registo original · não editável")).toBeVisible();
  const highlighted = page.locator('[data-testid="transcript-line"][data-highlighted]');
  await expect(highlighted).toContainText("Decidimos assim e eu trato do envio.");
  await expect(page.getByTestId("transcript-line")).toHaveCount(5);

  // Search ignoring accents and case.
  await page.getByLabel("Pesquisar na transcrição").fill("FORMACAO");
  await expect(page.getByTestId("transcript-line")).toHaveCount(1);
  await expect(page.getByTestId("transcript-line").locator("mark")).toHaveText("formação");
  await page.getByLabel("Pesquisar na transcrição").fill("xyz");
  await expect(page.getByText("Nada encontrado na transcrição.")).toBeVisible();

  // Arrows switch tabs: Summary · For me · Transcript.
  await page.getByRole("tab", { name: "Transcrição" }).press("ArrowLeft");
  await expect(page.getByRole("tab", { name: "Para mim" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await page.getByRole("tab", { name: "Para mim" }).press("ArrowLeft");
  await expect(page.getByRole("tab", { name: "Resumo" })).toHaveAttribute("aria-selected", "true");
});

test("tasks: the AI's go to Marta; the user creates only for themselves and marks their own", async ({
  page,
}) => {
  await signIn(page, at("joana.faria"));
  await page.goto(meetingUrl);
  await expect(tasks(page)).toHaveCount(2);
  // Marta's: Joana (a user) can only read them.
  await expect(tasks(page).first()).toContainText("Combinado.");
  await expect(tasks(page).first().getByRole("checkbox")).toBeDisabled();

  await page.getByRole("button", { name: "Criar tarefa" }).click();
  const sheet = page.getByRole("dialog", { name: "Nova tarefa" });
  await expect(sheet.getByLabel("Responsável")).toHaveValue("Joana Faria (tu)");
  await expect(sheet).toContainText("Como Utilizador, só podes criar tarefas para ti.");
  await sheet.getByRole("button", { name: "Criar tarefa" }).click();
  await expect(sheet).toContainText("Descreve a tarefa.");
  await sheet.getByLabel("Tarefa").fill("Rever a proposta revista antes do envio");
  await sheet.getByLabel("Observações").fill("Confirmar os valores da formação.");
  await sheet.getByRole("button", { name: "Criar tarefa" }).click();
  await expect(toasts(page).filter({ hasText: "Tarefa criada" })).toContainText("Atribuída a ti.");
  await expect(tasks(page)).toHaveCount(3);
  const mine = tasks(page).filter({ hasText: "Rever a proposta revista" });
  await expect(mine).toContainText("Confirmar os valores da formação.");
  await expect(mine).toContainText("Sem prazo");
  await expect(page.getByText("0/3")).toBeVisible();

  await mine.getByRole("checkbox").click();
  await expect(mine).toContainText("Feito");
  await expect(page.getByText("1/3")).toBeVisible();
  await page.reload();
  await expect(tasks(page).filter({ hasText: "Rever a proposta revista" })).toContainText("Feito");
  await signOut(page);
});

test("the admin assigns to someone else, who is notified; anyone not present cannot see the meeting", async ({
  page,
}) => {
  // The admin sees every meeting and assigns to any colleague.
  await signIn(page, at("rui.almeida"));
  await page.goto(meetingUrl);
  await page.getByRole("button", { name: "Criar tarefa" }).click();
  const sheet = page.getByRole("dialog", { name: "Nova tarefa" });
  await sheet.getByLabel("Tarefa").fill("Preparar o orçamento da formação");
  await sheet.getByLabel("Responsável").click();
  await page.getByRole("option", { name: "Tiago Moreira" }).click();
  await sheet.getByLabel("Prazo").fill("2026-12-04");
  await sheet.getByRole("button", { name: "Criar tarefa" }).click();
  await expect(toasts(page).filter({ hasText: "Tarefa criada" })).toContainText(
    "Atribuída a Tiago Moreira. Recebeu uma notificação.",
  );
  await expect(tasks(page).filter({ hasText: "Preparar o orçamento" })).toContainText("4 dez");
  await signOut(page);

  // Tiago gets the notification, but was not in the meeting: he cannot see it.
  await signIn(page, at("tiago.moreira"));
  await page.getByRole("button", { name: /^Notificações, \d+ por ler$/ }).click();
  await expect(
    page.locator('[aria-labelledby="notifications-title"] ul button').first(),
  ).toContainText("Rui Almeida atribuiu-te uma tarefa");
  await page.goto(meetingUrl);
  await expect(page.getByText("This page could not be found.")).toBeVisible();
  await expect(page.getByText("Revisão de proposta")).toHaveCount(0);
});

test("edit the summary: new version, edited and added decisions, versions and restore", async ({
  page,
}) => {
  await signIn(page, at("joana.faria"));
  await page.goto(meetingUrl);
  await page.getByRole("button", { name: "Editar" }).click();
  await expect(page.getByText("A editar o resumo")).toBeVisible();
  await page
    .getByRole("textbox", { name: "Resumo" })
    .fill("Texto revisto pela equipa.\n\nSegundo parágrafo.");
  await page
    .getByLabel("Decisão 1", { exact: true })
    .fill("Combinado: proposta revista até sexta.");
  await page.getByRole("button", { name: "Adicionar decisão" }).click();
  await page.getByLabel("Decisão 3", { exact: true }).fill("Próxima reunião na semana que vem.");
  await page.getByRole("button", { name: "Guardar alterações" }).click();
  await expect(toasts(page).filter({ hasText: "Resumo atualizado" })).toContainText(
    "Versão 2 guardada.",
  );
  await expect(page.getByText("Texto revisto pela equipa.")).toBeVisible();
  await expect(page.getByText(/^Editado por Joana Faria · hoje, \d\d:\d\d$/)).toBeVisible();
  await expect(page.getByText("Marta Silva · editada por Joana Faria · 00:00:16")).toBeVisible();
  await expect(page.getByText("Adicionada por Joana Faria")).toBeVisible();

  // Versions: view 1 (read-only) and restore it (version 3).
  await page.getByRole("button", { name: "Versões (2)" }).click();
  const sheet = page.getByRole("dialog", { name: "Versões do resumo" });
  await expect(sheet.getByTestId("summary-version")).toHaveCount(2);
  await expect(sheet.getByTestId("summary-version").first()).toContainText(
    "Editado por Joana Faria",
  );
  await expect(sheet.getByTestId("summary-version").last()).toContainText("Gerado pela IA");
  await sheet.getByTestId("summary-version").last().getByRole("button", { name: "Ver" }).click();
  await expect(page.getByText(/^Estás a ver a versão 1 · Gerado pela IA · /)).toBeVisible();
  await expect(page.getByRole("button", { name: "Editar" })).toHaveCount(0);
  await page.getByRole("button", { name: "Restaurar esta versão" }).click();
  await expect(page.getByRole("alertdialog")).toContainText("Restaurar a versão 1?");
  await page.getByRole("alertdialog").getByRole("button", { name: "Restaurar" }).click();
  await expect(toasts(page).filter({ hasText: "Versão restaurada" })).toContainText(
    "Versão 3 guardada.",
  );
  await expect(page.getByRole("button", { name: "Versões (3)" })).toBeVisible();
  await expect(page.getByText(/Reunião entre Marta Silva e Carla Nunes/)).toBeVisible();

  // Note: another version.
  await page.getByRole("button", { name: "Adicionar nota" }).click();
  await page.getByRole("button", { name: "Guardar nota" }).click();
  await expect(toasts(page).filter({ hasText: "A nota está vazia" })).toBeVisible();
  await page.getByLabel("Notas").fill("O cliente confirmou por telefone.");
  await page.getByRole("button", { name: "Guardar nota" }).click();
  await expect(toasts(page).filter({ hasText: "Nota adicionada" })).toContainText(
    "Versão 4 guardada.",
  );
  await expect(page.getByText("O cliente confirmou por telefone.")).toBeVisible();
  await signOut(page);
});

test("notes: the author edits and removes theirs with confirmation; it stays in the previous versions", async ({
  page,
}) => {
  await signIn(page, at("joana.faria"));
  await page.goto(meetingUrl);
  await page.getByRole("button", { name: "Adicionar nota" }).click();
  await page.getByLabel("Notas").fill("Nota por engano.");
  await page.getByRole("button", { name: "Guardar nota" }).click();
  await expect(toasts(page).filter({ hasText: "Nota adicionada" })).toContainText(
    "Versão 5 guardada.",
  );

  // Edit: new version, marked "edited".
  const note = (text: string) => page.getByTestId("summary-note").filter({ hasText: text });
  await note("Nota por engano.").getByRole("button", { name: "Editar" }).click();
  await page.getByLabel("Notas").fill("Era uma tarefa, não uma nota.");
  await page.getByRole("button", { name: "Guardar nota" }).click();
  await expect(toasts(page).filter({ hasText: "Nota editada" })).toContainText(
    "Versão 6 guardada.",
  );
  await expect(note("Era uma tarefa, não uma nota.")).toContainText("editada");

  // Remove: asks for confirmation; the other note stays.
  await note("Era uma tarefa, não uma nota.").getByRole("button", { name: "Remover" }).click();
  await expect(page.getByRole("alertdialog")).toContainText("Remover esta nota?");
  await page.getByRole("alertdialog").getByRole("button", { name: "Remover" }).click();
  await expect(toasts(page).filter({ hasText: "Nota removida" })).toContainText(
    "Versão 7 guardada.",
  );
  await expect(page.getByText("Era uma tarefa, não uma nota.")).toHaveCount(0);
  await expect(page.getByText("O cliente confirmou por telefone.")).toBeVisible();

  // In the versions: «Removeu uma nota»; version 6 still has the note.
  await page.getByRole("button", { name: "Versões (7)" }).click();
  const sheet = page.getByRole("dialog", { name: "Versões do resumo" });
  await expect(sheet.getByTestId("summary-version").first()).toContainText("Removeu uma nota");
  await sheet.getByTestId("summary-version").nth(1).getByRole("button", { name: "Ver" }).click();
  await expect(page.getByText(/^Estás a ver a versão 6 · /)).toBeVisible();
  await expect(page.getByText("Era uma tarefa, não uma nota.")).toBeVisible();
  // Old versions cannot be edited or have notes removed.
  await expect(page.getByTestId("summary-note").getByRole("button")).toHaveCount(0);
  await signOut(page);
});

test("share with a colleague and by email; the recipient reads only what was included", async ({
  page,
}) => {
  await signIn(page, at("joana.faria"));
  await page.goto(meetingUrl);
  await page.getByRole("button", { name: "Partilhar", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Partilhar reunião" });
  await dialog.getByLabel("Adicionar pessoas ou emails").fill("ninguém");
  await dialog.getByRole("button", { name: "Adicionar" }).click();
  await expect(toasts(page).filter({ hasText: "Pessoa não encontrada" })).toBeVisible();
  await dialog.getByLabel("Adicionar pessoas ou emails").fill("Inês Carvalho");
  await dialog.getByLabel("Adicionar pessoas ou emails").fill("Tiago Moreira");
  await dialog.getByLabel("Adicionar pessoas ou emails").press("Enter");
  await dialog.getByLabel("Adicionar pessoas ou emails").fill("carla.nunes@clientenorte.example");
  await dialog.getByRole("button", { name: "Adicionar" }).click();
  await expect(dialog).toContainText("Tiago MoreiraNa plataforma");
  await expect(dialog).toContainText("carla.nunes@clientenorte.exampleResumo por email");
  await dialog.getByLabel("Tarefas").uncheck();
  await dialog.getByRole("button", { name: "Partilhar" }).click();
  await expect(toasts(page).filter({ hasText: "Reunião partilhada" })).toContainText(
    "Com 2 pessoas · 1 por email.",
  );
  const shared = page.getByRole("region", { name: "Partilhado com" });
  await expect(shared).toContainText("Tiago Moreira");
  await expect(shared).toContainText("carla.nunes@clientenorte.example");
  await signOut(page);

  // Tiago is notified and reads only the summary (no tasks or transcript), without editing or
  // sharing.
  await signIn(page, at("tiago.moreira"));
  await page.getByRole("button", { name: /^Notificações, \d+ por ler$/ }).click();
  const bell = page.locator('[aria-labelledby="notifications-title"] ul button');
  await expect(bell.first()).toContainText("Joana Faria partilhou «Revisão de proposta» contigo");
  await bell.first().click();
  await expect(page.getByText("Partilhada contigo por Joana Faria")).toBeVisible();
  await expect(page.getByText("O cliente confirmou por telefone.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Editar" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Partilhar", exact: true })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Tarefas" })).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "Transcrição" })).toHaveCount(0);
  await expect(
    page.getByText(
      "Só quem esteve na reunião, o project manager do projeto ou um admin pode partilhar e editar.",
    ),
  ).toBeVisible();
});

test("For me and Export: generates the personal summary and downloads the PDF, Word and Markdown", async ({
  page,
}) => {
  // Joana sent the assistant and does not speak in the simulated meeting.
  await signIn(page, at("joana.faria"));
  await page.goto(meetingUrl);
  await page.getByRole("tab", { name: "Para mim" }).click();
  await expect(page.getByText("Só tu vês")).toBeVisible();
  await expect(page.getByText("Um resumo só para ti")).toBeVisible();
  await page.getByRole("button", { name: "Gerar o meu resumo" }).click();
  await expect(page.getByText(/^Nada nesta reunião te menciona diretamente\./)).toBeVisible();
  await expect(page.getByText("Relevante para o teu trabalho")).toBeVisible();
  await expect(page.getByRole("button", { name: "Gerar de novo" })).toBeVisible();

  for (const [label, ext] of [
    ["PDF", "pdf"],
    ["Word", "docx"],
    ["Markdown", "md"],
  ] as const) {
    await page.getByRole("button", { name: "Exportar" }).click();
    if (ext === "pdf") await page.getByLabel("Incluir a transcrição completa").check();
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: new RegExp(`^${label}`) }).click();
    // Ex.: 2026-11-13-revisao-de-proposta.pdf
    const name = (await download).suggestedFilename();
    expect(name.endsWith(`-revisao-de-proposta.${ext}`)).toBe(true);
    expect(name.slice(0, 10)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    await expect(toasts(page).filter({ hasText: "Ficheiro descarregado" }).first()).toBeVisible();
  }
});

test("For me: the quotes where the person is mentioned come between «…»", async ({ page }) => {
  // Marta speaks in the simulated meeting (her utterances appear as quotes), but the meeting is
  // Joana's: Joana shares it with her, with the transcript.
  await signIn(page, at("joana.faria"));
  await page.goto(meetingUrl);
  await page.getByRole("button", { name: "Partilhar", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Partilhar reunião" });
  await dialog.getByLabel("Adicionar pessoas ou emails").fill("Marta Silva");
  await dialog.getByLabel("Adicionar pessoas ou emails").press("Enter");
  await expect(dialog).toContainText("Marta SilvaNa plataforma");
  await dialog.getByLabel("Transcrição").check();
  await dialog.getByRole("button", { name: "Partilhar" }).click();
  await expect(toasts(page).filter({ hasText: "Reunião partilhada" })).toBeVisible();
  await signOut(page);

  await signIn(page, at("marta.silva"));
  await page.goto(meetingUrl);
  await page.getByRole("tab", { name: "Para mim" }).click();
  await page.getByRole("button", { name: "Gerar o meu resumo" }).click();
  await expect(page.getByText("Onde és mencionado")).toBeVisible();
  const quotes = page.locator("span", { hasText: /^«.+»$/ });
  await expect(quotes.first()).toBeVisible();
  await expect(page.locator("span", { hasText: /^“.+”$/ })).toHaveCount(0);
});

test("with the summary ready, the project menu no longer mentions auto-sharing", async ({
  page,
}) => {
  await signIn(page, at("joana.faria"));
  await page.goto(meetingUrl);
  await page.getByRole("button", { name: "Mudar o projeto" }).click();
  const menu = page.getByRole("menu");
  await expect(menu).toContainText(
    "O project manager do projeto que escolheres pode ver, editar e partilhar a reunião.",
  );
  await expect(menu).not.toContainText("partilha automática");
});

test("participant without an email: link to a colleague, who can then see the meeting; unlinking takes it away", async ({
  page,
  browser,
}) => {
  // The first test's meeting: Carla Nunes came from Recall.ai without an email.
  await signIn(page, at("rui.almeida"));
  const ali = meetingUrl;
  await page.goto(ali);
  const people = page.getByRole("region", { name: "Participantes" });
  await expect(people.getByText("Carla Nunes")).toBeVisible();

  await people.getByRole("button", { name: "Associar Carla Nunes a um colega" }).click();
  await page.getByRole("menuitem", { name: "Sofia Rocha" }).click();
  await expect(toasts(page).filter({ hasText: "Participante associado" })).toContainText(
    "Sofia Rocha passa a ver esta reunião.",
  );
  await expect(people.getByText("Na reunião: Carla Nunes")).toBeVisible();

  // Sofia, who was not there, can now see the meeting.
  const sofia = await browser.newPage();
  await signIn(sofia, at("sofia.rocha"));
  await sofia.goto(ali);
  await expect(sofia.getByRole("heading", { level: 1 })).toContainText("Revisão de proposta");

  // In Admin › Users, the name appears under Sofia, and the Admin can remove it.
  await page.goto("/pt/gestao");
  await page.getByRole("button", { name: "Editar Sofia Rocha" }).click();
  const sheet = page.getByRole("dialog", { name: "Editar utilizador" });
  await expect(sheet.getByRole("region", { name: "Nomes nas reuniões" })).toContainText(
    "Carla Nunes",
  );
  // Removing the name in Admin: the link made by hand in this meeting stays.
  await sheet.getByRole("button", { name: "Tirar o nome Carla Nunes" }).click();
  await page
    .getByRole("alertdialog", { name: "Tirar o nome Carla Nunes?" })
    .getByRole("button", { name: "Tirar" })
    .click();
  await expect(sheet.getByText("Nenhum nome associado.")).toBeVisible();
  await page.keyboard.press("Escape");

  // Unlink: Sofia can no longer see it.
  await page.goto(ali);
  await people.getByRole("button", { name: "Desassociar Sofia Rocha" }).click();
  await expect(toasts(page).filter({ hasText: "Associação desfeita" })).toBeVisible();
  await expect(
    people.getByRole("button", { name: "Associar Carla Nunes a um colega" }),
  ).toBeVisible();
  await sofia.goto(ali);
  await expect(sofia.getByText("This page could not be found.")).toBeVisible();
  await sofia.close();

  await page.goto("/pt/gestao");
  await page.getByRole("button", { name: "Editar Sofia Rocha" }).click();
  await expect(sheet.getByText("Nenhum nome associado.")).toBeVisible();
});
