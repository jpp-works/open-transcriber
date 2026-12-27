import { expect, test } from "@playwright/test";
import { countEmails, waitForEmail } from "./helpers";
import { DEMO_REQUEST_TO } from "./constants";

// Landing page.

const SHOTS = process.env.LANDING_SHOTS_DIR;

test.describe("landing page without a session", () => {
  test("the root opens the landing page: PT for Portuguese, EN for other languages", async ({
    browser,
  }) => {
    for (const [browserLocale, path, title] of [
      ["pt-PT", "/pt", "Saia de cada reunião com tudo decidido e atribuído."],
      ["en-US", "/en", "Leave every meeting with everything decided and assigned."],
      ["fr-FR", "/en", "Leave every meeting with everything decided and assigned."],
    ] as const) {
      const context = await browser.newContext({ locale: browserLocale });
      const page = await context.newPage();
      await page.goto("/");
      await expect(page).toHaveURL(new RegExp(`${path}$`));
      await expect(page.getByRole("heading", { level: 1 })).toContainText(title);
      await context.close();
    }
  });

  test("«Entrar» leads to sign-in in the page's language; the switcher changes language", async ({
    page,
  }) => {
    await page.goto("/pt");
    await page.getByRole("link", { name: "Entrar" }).click();
    await expect(page).toHaveURL(/\/pt\/entrar$/);

    await page.goto("/pt");
    await page.getByRole("button", { name: "EN", exact: true }).click();
    await expect(page).toHaveURL(/\/en$/);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Leave every meeting");
    await page.getByRole("link", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/en\/sign-in$/);
  });

  test("«Experimentar agora» points to the demo, without robots following it", async ({ page }) => {
    await page.goto("/pt");
    const tryNow = page.getByRole("link", { name: "Experimentar agora" });
    await expect(tryNow).toHaveAttribute("href", "/pt/demo");
    await expect(tryNow).toHaveAttribute("rel", "nofollow");
    await expect(page.getByText("Abre sem registo, com dados de exemplo.")).toBeVisible();
  });

  test("the hero says which platforms it works with, in PT and EN", async ({ page }) => {
    for (const locale of ["pt", "en"]) {
      await page.goto(`/${locale}`);
      await expect(page.getByText("Teams · Google Meet · Zoom")).toBeVisible();
    }
  });

  test("with a session cookie that is no longer valid, shows the landing page", async ({
    context,
    page,
  }) => {
    await context.addCookies([
      { name: "transcriber.session_token", value: "expirada.x", url: "http://localhost:3300" },
    ]);
    await page.goto("/pt");
    await expect(page).toHaveURL(/\/pt$/);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  });

  test("the request also goes through with a session cookie that is no longer valid", async ({
    context,
    page,
  }) => {
    await context.addCookies([
      { name: "transcriber.session_token", value: "expirada.x", url: "http://localhost:3300" },
    ]);
    await page.goto("/en");
    const before = await countEmails(DEMO_REQUEST_TO, "demoRequest");
    await page.getByLabel("Name").fill("John Example");
    await page.getByLabel("Email").fill("john@example.test");
    await page.getByLabel("Company").fill("Example Works Ltd");
    await page.getByRole("button", { name: "Send request" }).click();
    await expect(page.getByText("Thank you.", { exact: false })).toBeVisible();
    const email = await waitForEmail(DEMO_REQUEST_TO, "demoRequest", before);
    expect(email.text).toContain("Inglês");
  });

  test("the language URLs for search engines are complete", async ({ page }) => {
    await page.goto("/pt");
    await expect(page.locator('link[rel="alternate"][hreflang="en"]')).toHaveAttribute(
      "href",
      "http://localhost:3300/en",
    );
  });

  test("the top links lead to the How it works, Features and Security sections", async ({
    page,
  }) => {
    await page.goto("/pt");
    const nav = page.getByRole("navigation", { name: "Secções da página" });
    for (const [name, hash, heading] of [
      ["Como funciona", "#como-funciona", "Três passos. Nenhum é tomar notas."],
      ["Funcionalidades", "#funcionalidades", "A semana inteira, com o assistente onde é preciso."],
      ["Segurança", "#seguranca", "Os dados são da sua empresa"],
    ] as const) {
      await nav.getByRole("link", { name }).click();
      await expect(page).toHaveURL(new RegExp(`${hash}$`));
      await expect(page.getByRole("heading", { name: heading })).toBeInViewport();
    }
  });

  test("the app screenshots appear in the page's language, with alternative text", async ({
    page,
  }) => {
    await page.goto("/pt");
    const agendaPt = page.getByRole("img", { name: /A agenda semanal do transcriber/ });
    await expect(agendaPt).toHaveAttribute("src", /agenda-pt/);
    await expect(page.getByRole("img", { name: /Uma reunião no transcriber/ })).toHaveAttribute(
      "src",
      /meeting-pt/,
    );
    await page.goto("/en");
    await expect(page.getByRole("img", { name: /The transcriber weekly agenda/ })).toHaveAttribute(
      "src",
      /agenda-en/,
    );
    await expect(page.getByRole("img", { name: /A meeting in transcriber/ })).toHaveAttribute(
      "src",
      /meeting-en/,
    );
  });

  test('the hero cards and "For me" appear with example data, in PT and EN', async ({ page }) => {
    await page.goto("/pt");
    await expect(page.getByText("Assistente na reunião")).toBeVisible();
    await expect(page.getByText("Levar o orçamento à direção")).toBeVisible();
    await expect(page.getByText("Portal de clientes avança primeiro")).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Não pôde ir? Veja só o que lhe cabe." }),
    ).toBeVisible();
    await expect(page.getByText("Foi mencionado 2 vezes", { exact: false })).toBeVisible();
    await page.goto("/en");
    await expect(page.getByText("Assistant in the meeting")).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Couldn't make it? See only what concerns you." }),
    ).toBeVisible();
  });

  test('with "reduce motion", nothing moves in the hero', async ({ browser }) => {
    const context = await browser.newContext({ reducedMotion: "reduce" });
    const page = await context.newPage();
    await page.goto("/pt");
    await expect(page.getByText("Assistente na reunião")).toBeVisible();
    // Floating cards, sound bars and the "Recording" dot: none is animated.
    const animated = await page.evaluate(() =>
      [...document.querySelectorAll("main > div:first-child *")]
        .filter((el) => getComputedStyle(el).animationName !== "none")
        .map(
          (el) => `${el.tagName} ${el.getAttribute("class")} ${getComputedStyle(el).animationName}`,
        ),
    );
    expect(animated).toEqual([]);
    await context.close();
  });

  test('without "reduce motion", the hero cards float', async ({ page }) => {
    await page.goto("/pt");
    const card = page
      .getByText("Assistente na reunião")
      .locator("xpath=ancestor::div[contains(@class,'absolute')][1]");
    expect(await card.evaluate((el) => getComputedStyle(el).animationName)).toBe("float");
  });

  test("robots.txt allows indexing of the landing page only", async ({ request }) => {
    const text = await (await request.get("/robots.txt")).text();
    expect(text).toContain("Disallow: /");
    expect(text).toContain("Allow: /pt$");
  });
});

test("anyone in the demo who opens the landing page goes back to their demo", async ({ page }) => {
  await page.goto("/pt/demo");
  await page.waitForURL(/\/pt\/agenda/, { timeout: 60_000 });
  await page.goto("/pt");
  await expect(page).toHaveURL(/\/pt\/agenda/);
});

test.describe("request a demo", () => {
  test("required fields, valid email; then the request arrives and the thank-you appears", async ({
    page,
  }) => {
    await page.goto("/pt");
    // There is one «Pedir demonstração» at the top and another in the hero: this uses the hero's.
    await page.getByRole("main").getByRole("link", { name: "Pedir demonstração" }).click();
    await expect(page).toHaveURL(/#pedir-demonstracao$/);

    const send = page.getByRole("button", { name: "Enviar pedido" });
    await send.click();
    await expect(page.getByText("Preencha este campo.")).toHaveCount(3);

    await page.getByLabel("Nome").fill("Marta Fictícia");
    await page.getByLabel("Email").fill("marta@");
    await page.getByLabel("Empresa").fill("Obras Norte, Lda.");
    await send.click();
    await expect(page.getByText("Escreva um email válido.")).toBeVisible();

    const before = await countEmails(DEMO_REQUEST_TO, "demoRequest");
    await page.getByLabel("Email").fill("marta@exemplo.test");
    await send.click();
    await expect(
      page.getByText("Obrigado. Recebemos o seu pedido e respondemos em breve."),
    ).toBeFocused();
    const email = await waitForEmail(DEMO_REQUEST_TO, "demoRequest", before);
    expect(email.text).toContain("Marta Fictícia");
    expect(email.text).toContain("Obras Norte, Lda.");
    expect(email.text).toContain("Português");
    expect((email as unknown as { replyTo: string }).replyTo).toBe("marta@exemplo.test");
  });

  test("keyboard users never reach the hidden field", async ({ page }) => {
    await page.goto("/pt");
    await page.getByLabel("Nome").focus();
    const visited: string[] = [];
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press("Tab");
      visited.push(await page.evaluate(() => document.activeElement?.id ?? ""));
    }
    expect(visited).not.toContain("demo-extra");
    expect(visited.slice(0, 2)).toEqual(["demo-email", "demo-company"]);
  });
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test("one column, no sideways scroll, and full-width buttons", async ({ page }) => {
    await page.goto("/pt");
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    const demo = await page.getByRole("link", { name: "Pedir demonstração" }).boundingBox();
    const tryNow = await page.getByRole("link", { name: "Experimentar agora" }).boundingBox();
    expect(demo!.width).toBeGreaterThan(320);
    expect(tryNow!.width).toBeCloseTo(demo!.width, 0);
    expect(tryNow!.y).toBeGreaterThan(demo!.y);
    // The floating cards are hidden so they do not cover the meeting screenshot.
    await expect(page.getByText("Assistente na reunião")).toBeHidden();
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/landing-375-pt.png`, fullPage: true });
  });
});

test("landing page screenshots (only with LANDING_SHOTS_DIR)", async ({ browser }) => {
  test.skip(!SHOTS, "only for the screenshots");
  for (const width of [1280, 1920]) {
    for (const locale of ["pt", "en"]) {
      const context = await browser.newContext({ viewport: { width, height: 900 } });
      const page = await context.newPage();
      await page.goto(`/${locale}`);
      await page.screenshot({ path: `${SHOTS}/landing-${width}-${locale}.png`, fullPage: true });
      await context.close();
    }
  }
});
