import { expect, test, type Locator, type Page } from "@playwright/test";
import { E2E_DOMAINS, TUTORIAL_DOMAIN } from "./constants";
import { measure, signIn } from "./helpers";

// The app on a phone (narrower than 768 px): menu at the bottom, one column and touch-sized
// controls. Uses the demo (fictitious data, one copy per test), except where an account is needed.
// No device profile: those of an iPhone need WebKit, and CI only installs Chromium.
test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

const nav = (page: Page) => page.getByRole("navigation", { name: "Navegação principal" });
const toasts = (page: Page) => page.locator("[data-sonner-toast]");
const title = (page: Page) => page.getByRole("heading", { level: 1 }).filter({ visible: true });

async function openDemo(page: Page, locale: "pt" | "en" = "pt") {
  await page.goto(`/${locale}/demo`);
  await page.waitForURL(/\/(pt\/agenda|en\/calendar)/, { timeout: 60_000 });
  await page.locator(".transcriber-tour-skip").click();
  await expect(page.locator(".driver-popover")).toHaveCount(0);
}

/**
 * The page has no sideways scroll and nothing sticks out of its card. A phone zooms out to fit a page
 * that is too wide (`innerWidth` grows with it), so the width is compared with the real screen.
 */
async function expectFits(page: Page) {
  expect(await page.evaluate(() => window.innerWidth)).toBe(page.viewportSize()!.width);
  expect(await measure(page)).toEqual({ overflowing: [], sideScroll: false });
}

test.describe("menu and notices", () => {
  test("the menu is at the bottom, opens each screen and never covers the end of the page", async ({
    page,
  }) => {
    await openDemo(page);
    await expect(nav(page).getByRole("link")).toHaveText([
      "Agenda",
      "Histórico",
      "Tarefas",
      "Gestão",
    ]);
    const box = (await nav(page).boundingBox())!;
    expect(Math.round(box.y + box.height)).toBe(844);
    expect(box.width).toBe(390);

    for (const [name, url] of [
      ["Histórico", /\/pt\/historico/],
      ["Tarefas", /\/pt\/tarefas/],
      ["Gestão", /\/pt\/gestao/],
      ["Agenda", /\/pt\/agenda/],
    ] as const) {
      await nav(page).getByRole("link", { name }).tap();
      await expect(page).toHaveURL(url);
      await expect(title(page)).toHaveText(name);
      await expect(nav(page).getByRole("link", { name })).toHaveAttribute("aria-current", "page");
      // Scrolled to the end, the last content stays above the menu.
      const gap = await page.evaluate(() => {
        window.scrollTo(0, document.documentElement.scrollHeight);
        const content = [...document.querySelectorAll("main > *")].filter(
          (el) => el.getBoundingClientRect().height > 0,
        );
        const end = Math.max(...content.map((el) => el.getBoundingClientRect().bottom));
        return document.querySelector("[data-tab-bar]")!.getBoundingClientRect().top - end;
      });
      expect(gap).toBeGreaterThanOrEqual(0);
    }
  });

  test("without Admin there are three tabs; the profile menu fits and its notice stays above the menu", async ({
    page,
  }) => {
    await signIn(page, `joana.faria@${E2E_DOMAINS.mobile}`);
    await expect(nav(page).getByRole("link")).toHaveText(["Agenda", "Histórico", "Tarefas"]);
    await page.getByRole("button", { name: "Perfil" }).tap();
    const panel = page.getByRole("dialog", { name: "Perfil" });
    const box = (await panel.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    await panel.getByRole("switch", { name: "Emails de notificação" }).tap();
    await expect(toasts(page).first()).toBeVisible();
    await expect
      .poll(async () => {
        const toast = (await toasts(page).first().boundingBox())!;
        return toast.y + toast.height;
      })
      .toBeLessThanOrEqual((await nav(page).boundingBox())!.y);
  });

  test("a wide company logo shrinks instead of covering the bell and the profile", async ({
    page,
  }) => {
    await signIn(page, `rui.almeida@${E2E_DOMAINS.mobile}`);
    await page.goto("/pt/gestao?separador=definicoes");
    await page.getByRole("switch", { name: "Mostrar o logótipo da empresa" }).tap();
    await page.locator('input[type="file"]').setInputFiles({
      name: "logo.svg",
      mimeType: "image/svg+xml",
      buffer: Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="60"><rect width="400" height="60" fill="#2f6b4f"/></svg>',
      ),
    });
    await page.getByRole("button", { name: "Guardar definições" }).tap();
    const logo = page.getByRole("banner").getByRole("img");
    await expect(logo).toBeVisible();
    for (const width of [390, 320, 768, 810]) {
      await page.setViewportSize({ width, height: 844 });
      const box = (await logo.boundingBox())!;
      const bell = (await page.getByRole("button", { name: /^Notificações/ }).boundingBox())!;
      expect(box.width).toBeGreaterThan(20);
      expect(box.x + box.width).toBeLessThanOrEqual(bell.x);
      // On a tablet the tabs are in the bar too, between the logo and the bell.
      if (width >= 768) {
        const tabs = (await nav(page).boundingBox())!;
        expect(box.x + box.width).toBeLessThanOrEqual(tabs.x);
        const last = (await nav(page).getByRole("link").last().boundingBox())!;
        expect(last.x + last.width).toBeLessThanOrEqual(bell.x);
      }
      expect(await page.evaluate(() => window.innerWidth)).toBe(width);
    }
  });

  for (const locale of ["pt", "en"] as const) {
    test(`the demo banner has two lines, with the three people side by side (${locale})`, async ({
      page,
    }) => {
      await openDemo(page, locale);
      const pt = locale === "pt";
      const banner = page.getByRole("region", { name: pt ? "Demonstração" : "Demo", exact: true });
      const notice = banner.getByText(
        pt ? "Dados de exemplo. Nada é guardado." : "Sample data. Nothing is saved.",
        { exact: true },
      );
      const tutorial = banner.getByRole("button", { name: pt ? "Ver tutorial" : "View tutorial" });
      const people = banner.getByRole("group").getByRole("button");
      await expect(people).toHaveText([pt ? "Utilizador" : "User", "Project manager", "Admin"]);
      for (const width of [360, 393]) {
        await page.setViewportSize({ width, height: 844 });
        const middle = async (item: Locator) => {
          const box = (await item.boundingBox())!;
          return box.y + box.height / 2;
        };
        // First line: the notice and the tutorial. Second: the three people.
        expect(Math.abs((await middle(notice)) - (await middle(tutorial)))).toBeLessThan(4);
        const line = await middle(people.first());
        const viewAs = banner.getByText(pt ? "Ver como" : "View as", { exact: true });
        await expect(viewAs).toBeVisible();
        expect(Math.abs((await middle(viewAs)) - line)).toBeLessThan(4);
        expect(line - (await middle(notice))).toBeGreaterThan(16);
        for (const person of await people.all()) {
          expect(Math.abs((await middle(person)) - line)).toBeLessThan(1);
          await expect(person).toBeInViewport({ ratio: 1 });
          // The name fits on a single line inside its button.
          expect(await person.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
          expect((await person.boundingBox())!.height).toBeLessThan(32);
        }
        await expectFits(page);
      }
    });
  }

  test("fields have 16 px text, so the iPhone does not zoom in when they are tapped", async ({
    page,
  }) => {
    await openDemo(page);
    const fields = page.locator("input:visible, textarea:visible");
    const check = async () => {
      await expect(fields.first()).toBeVisible();
      for (const field of await fields.all()) await expect(field).toHaveCSS("font-size", "16px");
    };
    await page.goto("/pt/historico");
    await check();
    await page.goto("/pt/tarefas");
    await page.getByRole("button", { name: "Nova tarefa" }).tap();
    await expect(page.getByRole("dialog")).toBeVisible();
    await check();
  });
});

test.describe("calendar", () => {
  const days = (page: Page) =>
    page.getByRole("group", { name: "Dias da semana" }).getByRole("button");
  const events = (page: Page) => page.getByTestId("agenda-day-event");

  /** The next week is all still to happen: every event with a link has its assistant scheduled. */
  async function nextWeek(page: Page) {
    await page.getByRole("link", { name: "Semana seguinte" }).tap();
    await expect(page).toHaveURL(/semana=/);
    await expect(days(page).first()).toHaveAttribute("aria-pressed", "true");
  }
  /** Goes through the days until the one with that event. */
  async function findEvent(page: Page, name: string) {
    const event = events(page).filter({ hasText: name }).first();
    for (const day of await days(page).all()) {
      await day.tap();
      if ((await event.count()) > 0) return event;
    }
    throw new Error(`No event «${name}» in the week.`);
  }

  test("one day at a time: tapping a day shows only its meetings, and the grid is not there", async ({
    page,
  }) => {
    await openDemo(page);
    await nextWeek(page);
    await expect(days(page)).toHaveCount(5);
    await expect(page.getByTestId("agenda-event").filter({ visible: true })).toHaveCount(0);
    const seen: string[] = [];
    for (const day of await days(page).all()) {
      await day.tap();
      await expect(day).toHaveAttribute("aria-pressed", "true");
      await expect(days(page).and(page.locator("[aria-pressed=true]"))).toHaveCount(1);
      // The daily meeting happens once a day: with more than one day on screen there would be more.
      await expect(events(page).filter({ hasText: "Daily — Projeto Aurora" })).toHaveCount(1);
      seen.push((await events(page).allInnerTexts()).join());
    }
    expect(new Set(seen).size).toBeGreaterThan(1);
    await expectFits(page);

    // "Today" goes back to this week.
    const next = page.url();
    await page.getByRole("link", { name: "Hoje" }).tap();
    await expect(page).not.toHaveURL(next);
    // At the weekend today is not in the list, and Monday is the one chosen.
    const now = days(page).and(page.locator("[aria-current=date]"));
    const chosen = (await now.count()) ? now : days(page).first();
    await expect(chosen).toHaveAttribute("aria-pressed", "true");
  });

  test("picking a day in the month opens that week on that day, and the month fits on a small screen", async ({
    page,
  }) => {
    await openDemo(page);
    await page.setViewportSize({ width: 320, height: 568 });
    await page.getByRole("button", { name: "Escolher data" }).tap();
    const month = page.getByRole("dialog", { name: "Escolher data" });
    await expect(month).toBeInViewport({ ratio: 1 });
    await month.getByRole("button", { name: "Mês seguinte" }).tap();
    // The Wednesday of the third row is always in the month on screen.
    const wednesday = month.getByRole("link").nth(2 * 7 + 2);
    const number = (await wednesday.innerText()).trim();
    await wednesday.tap();
    await expect(page).toHaveURL(/semana=/);
    await expect(days(page).nth(2)).toHaveAttribute("aria-pressed", "true");
    await expect(days(page).nth(2)).toContainText(number);
  });

  test("sending the assistant by link with a project", async ({ page }) => {
    await openDemo(page);
    const link = page.getByLabel("Enviar assistente para uma reunião agora");
    await expect(link).toBeHidden();
    await page.getByRole("button", { name: "Enviar assistente por link" }).tap();
    await expect(link).toBeFocused();
    await link.fill("https://zoom.us/j/444555666");
    await page.getByRole("combobox", { name: "Projeto" }).tap();
    await page.getByRole("option", { name: /Projeto Aurora/ }).tap();
    await expectFits(page);
    await page.getByRole("button", { name: "Enviar assistente", exact: true }).tap();
    await expect(toasts(page).filter({ hasText: "Assistente enviado" })).toBeVisible();
    // Once sent, the fields close and the assistant is in the panel.
    await expect(link).toBeHidden();
    await expect(page.getByRole("button", { name: "Enviar assistente por link" })).toBeFocused();
    await expect(
      page.getByTestId("active-assistant").filter({ hasText: "Reunião Zoom" }),
    ).toBeVisible();
  });

  test("a scheduled meeting: choosing its project, cancelling the assistant and sending it again", async ({
    page,
  }) => {
    await openDemo(page);
    await nextWeek(page);
    const retro = await findEvent(page, "Retrospetiva da equipa");
    await expect(retro).toHaveAttribute("data-state", "scheduled");
    await expect(retro).toContainText("Assistente agendado");
    await retro.tap();
    const popover = page.getByRole("dialog").filter({ hasText: "Retrospetiva da equipa" });
    await popover.getByRole("combobox", { name: "Projeto" }).tap();
    await page.getByRole("option", { name: /Projeto Aurora/ }).tap();
    await expect(toasts(page).filter({ hasText: "Projeto atualizado" })).toBeVisible();
    await expect(popover.getByRole("combobox", { name: "Projeto" })).toContainText(
      "Projeto Aurora",
    );

    await popover.getByRole("button", { name: "Cancelar assistente" }).tap();
    const confirm = page.getByRole("alertdialog");
    await confirm.getByRole("button", { name: "Cancelar assistente" }).tap();
    await expect(toasts(page).filter({ hasText: "Assistente cancelado" })).toBeVisible();
    await expect(retro).toHaveAttribute("data-state", "none");

    await retro.getByRole("button", { name: "Enviar assistente" }).tap();
    await expect(retro).toHaveAttribute("data-state", "scheduled");
  });

  test("without active assistants the panel takes up no space, and an empty day says so", async ({
    page,
  }) => {
    await signIn(page, `joana.faria@${E2E_DOMAINS.mobile}`);
    await expect(title(page)).toHaveText("Agenda");
    await expect(page.getByRole("region", { name: "Assistentes ativos" })).toBeHidden();
    await nextWeek(page);
    await expect(page.getByText("Sem reuniões neste dia.")).toBeVisible();
  });
});

test.describe("meeting", () => {
  async function openMeeting(page: Page) {
    await openDemo(page);
    await page.goto("/pt/historico");
    await page
      .getByTestId("history-meeting")
      .filter({ hasText: "Revisão de proposta — cliente Norte" })
      .first()
      .tap();
    await expect(title(page)).toHaveText("Revisão de proposta — cliente Norte");
  }

  test("one column: Export and Share under the title, the summary across the screen and the people at the end", async ({
    page,
  }) => {
    await openMeeting(page);
    const y = async (locator: ReturnType<Page["locator"]>) => (await locator.boundingBox())!.y;
    const summary = page.getByRole("tabpanel", { name: "Resumo" });
    const share = page.getByRole("button", { name: "Partilhar", exact: true });
    expect(await y(share)).toBeGreaterThan(await y(title(page)));
    expect(await y(share)).toBeLessThan(await y(summary));
    expect((await summary.boundingBox())!.width).toBeGreaterThan(350);
    const people = page.getByRole("region", { name: "Participantes" });
    const tasks = page.getByRole("region", { name: "Tarefas" });
    expect(await y(people)).toBeGreaterThan(await y(tasks));
    await expectFits(page);
  });

  test("Export and Share open inside the screen", async ({ page }) => {
    await openMeeting(page);
    await page.getByRole("button", { name: "Exportar" }).tap();
    const pdf = page.getByRole("button", { name: /PDF/ });
    await expect(pdf).toBeInViewport({ ratio: 1 });
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Partilhar", exact: true }).tap();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeInViewport({ ratio: 1 });
    await dialog.getByRole("button", { name: "Cancelar" }).tap();
    await expect(dialog).toHaveCount(0);
  });

  test("editing the summary fits even at 320 px", async ({ page }) => {
    await openMeeting(page);
    await page.setViewportSize({ width: 320, height: 568 });
    await page.getByRole("button", { name: "Editar", exact: true }).tap();
    await expect(page.getByRole("button", { name: "Guardar alterações" })).toBeVisible();
    await expectFits(page);
  });

  test("the minute of a decision opens the transcript at that point", async ({ page }) => {
    await openMeeting(page);
    await page.getByRole("button", { name: /00:05:02/ }).tap();
    await expect(page.locator("[data-highlighted]")).toBeInViewport();
    await expectFits(page);
  });
});

test.describe("history and tasks", () => {
  test("history: each title is shown whole and the filters fit", async ({ page }) => {
    await openDemo(page);
    await page.goto("/pt/historico?periodo=tudo&projeto=2026-014");
    const rows = page.getByTestId("history-meeting");
    await expect(rows.first()).toBeVisible();
    const cut = await rows.evaluateAll((all) =>
      all.flatMap((row) =>
        [...row.querySelectorAll("span")]
          .filter((el) => el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0)
          .map((el) => el.textContent),
      ),
    );
    expect(cut).toEqual([]);
    for (const name of ["Todos os projetos", "Período"]) {
      await expect(page.getByRole("combobox", { name })).toBeInViewport({ ratio: 1 });
    }
    await expect(page.getByRole("button", { name: "Contexto do projeto" })).toBeVisible();
    await expectFits(page);
  });

  test("tasks: one column at a time; changing the status moves the task", async ({ page }) => {
    await openDemo(page);
    await page.goto("/pt/tarefas");
    const columns = page.getByRole("group", { name: "Coluna" });
    const cards = page.getByTestId("task-card").filter({ visible: true });
    await expect(columns.getByRole("button")).toHaveText([/^Por fazer/, /^Em curso/, /^Feito/]);
    await expect(page.getByTestId("column-DOING")).toBeHidden();
    const task = cards.filter({ hasText: "Enviar proposta revista" });
    await expect(task).toHaveCount(1);
    await expect(page.getByText("Abre uma tarefa para mudar o Estado.")).toBeVisible();
    await expectFits(page);

    await task.getByRole("button").tap();
    const panel = page.getByRole("dialog");
    await panel.getByRole("combobox", { name: "Estado" }).tap();
    await page.getByRole("option", { name: "Em curso" }).tap();
    await panel.getByRole("button", { name: "Guardar" }).tap();
    await expect(panel).toHaveCount(0);
    await expect(task).toHaveCount(0);
    await columns.getByRole("button", { name: /Em curso/ }).tap();
    await expect(page.getByTestId("column-TODO")).toBeHidden();
    await expect(task).toHaveCount(1);
  });
});

test.describe("admin", () => {
  test("the five tabs are on screen; each person is a block of the same table, and Edit opens the panel", async ({
    page,
  }) => {
    await openDemo(page);
    await page.goto("/pt/gestao");
    const tabs = page.getByRole("navigation", { name: "Área de gestão" }).getByRole("link");
    await expect(tabs).toHaveCount(5);
    for (const tab of await tabs.all()) await expect(tab).toBeInViewport({ ratio: 1 });
    const row = page.getByRole("table").getByRole("row").filter({ hasText: "Joana Faria" });
    await expect(row.getByRole("rowheader")).toContainText("Joana Faria");
    await expect(row.getByRole("cell")).toHaveCount(4);
    await expectFits(page);
    await row.getByRole("button", { name: /Editar/ }).tap();
    const panel = page.getByRole("dialog");
    await expect(panel.getByRole("button", { name: "Guardar" })).toBeInViewport({ ratio: 1 });
    expect((await panel.boundingBox())!.width).toBeLessThanOrEqual(390);
    await panel.getByRole("button", { name: "Fechar" }).tap();
    await expect(panel).toHaveCount(0);
  });

  test("projects: the list comes first, and choosing one goes down to its details", async ({
    page,
  }) => {
    await openDemo(page);
    await page.goto("/pt/gestao?separador=projetos");
    const detail = page.getByRole("region", { name: "Dados do projeto" });
    await page.getByRole("button", { name: /Portal de clientes/ }).tap();
    await expect(detail.getByRole("heading", { name: "Portal de clientes" })).toBeInViewport({
      ratio: 1,
    });
    await expect.poll(async () => (await detail.boundingBox())!.y).toBeLessThan(200);
    await expectFits(page);
  });
});

test.describe("tutorial and widths", () => {
  test("the tutorial goes through every step inside the screen, even a small one", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto("/pt/demo");
    await page.waitForURL(/\/pt\/agenda/, { timeout: 60_000 });
    const balloon = page.locator(".driver-popover");
    for (let step = 1; step <= 12; step++) {
      await expect(balloon.locator(".driver-popover-progress-text")).toHaveText(`${step} de 12`, {
        timeout: 15_000,
      });
      await expect(balloon).toBeInViewport({ ratio: 1 });
      const footer = balloon.locator(".driver-popover-footer");
      expect(await footer.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
      if ((await balloon.innerText()).includes("Quadro de tarefas"))
        await expect(balloon).toContainText("Abre uma tarefa para mudar o Estado.");
      await balloon.getByRole("button", { name: step === 12 ? "Concluir" : "Seguinte" }).tap();
    }
    await expect(balloon).toHaveCount(0);
  });

  test("without assistants or meetings, the tutorial still points at something on screen", async ({
    page,
  }) => {
    await signIn(page, `tiago.moreira@${TUTORIAL_DOMAIN}`);
    const balloon = page.locator(".driver-popover");
    const next = balloon.getByRole("button", { name: "Seguinte" });
    await expect(balloon).toContainText("Enviar o assistente");
    await next.tap();
    await expect(balloon).toContainText(
      "Quando envias o assistente, aparece por baixo deste botão",
    );
    await next.tap();
    await expect(balloon).toContainText("A tua semana");
    await next.tap();
    // No meetings: the History tab, now at the bottom.
    await expect(balloon).toContainText("Resumo e versões");
    await expect(balloon).toBeInViewport({ ratio: 1 });
    await expect(page.locator('[data-tour="nav-history"].driver-active-element')).toBeInViewport();
  });

  const SCREENS = {
    pt: [
      "agenda",
      "historico?periodo=tudo",
      "tarefas?vista=equipa",
      "gestao",
      "gestao?separador=projetos",
      "gestao?separador=partilha",
      "gestao?separador=assistente",
      "gestao?separador=definicoes",
    ],
    en: [
      "calendar",
      "history?periodo=tudo",
      "tasks?vista=equipa",
      "management",
      "management?separador=projetos",
      "management?separador=partilha",
      "management?separador=assistente",
      "management?separador=definicoes",
    ],
  };
  for (const locale of ["pt", "en"] as const) {
    test(`no screen scrolls sideways between 320 and 1023 px (${locale})`, async ({ page }) => {
      test.setTimeout(120_000);
      await openDemo(page, locale);
      await page.goto(`/${locale}/${SCREENS[locale][1]}`);
      const meeting = await page
        .getByTestId("history-meeting")
        .filter({ hasText: "cliente Norte" })
        .first()
        .getAttribute("href");
      for (const path of [...SCREENS[locale].map((s) => `/${locale}/${s}`), meeting!]) {
        await page.goto(path);
        await expect(title(page)).toBeVisible();
        for (const width of [320, 375, 768, 1023]) {
          await page.setViewportSize({ width, height: 844 });
          await test.step(`${path} at ${width} px`, () => expectFits(page));
        }
      }
    });
  }
});
