import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import {
  openDemo,
  openReview,
  openTab,
  removeAssistant,
  sendAssistant,
  toasts,
  viewAs,
} from "./helpers";

// Nothing typed in the demo leaves the browser or is stored in it.

const MARK = "texto-secreto-do-visitante";

/** Really uses the demo: assistant, edits, exports, people. */
async function useEverything(page: Page) {
  await sendAssistant(page, MARK);
  await removeAssistant(page);
  await openReview(page);
  await page.getByRole("button", { name: "Editar" }).first().click();
  await page.getByRole("textbox", { name: "Resumo" }).fill(MARK);
  await page.getByRole("button", { name: "Guardar alterações" }).click();
  await expect(page.getByText(MARK)).toBeVisible();
  await page.getByRole("button", { name: "Exportar" }).click();
  await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("dialog", { name: "Exportar" }).getByRole("button", { name: ".pdf" }).click(),
  ]);
  await openTab(page, "Gestão");
  await page.getByRole("link", { name: "Definições" }).click();
  await page.getByLabel("Nome da empresa").fill(MARK);
  await page
    .getByRole("button", { name: /^Guardar/ })
    .first()
    .click();
  await expect(toasts(page).first()).toBeVisible();
  await openTab(page, "Histórico");
  await page.getByLabel("Pesquisar").fill(MARK);
  await expect(page.getByTestId("history-hit").first()).toBeVisible();
  await viewAs(page, "Utilizador");
}

test("only requests files from its own site, and what is typed never goes in a request", async ({
  page,
}) => {
  const requests: string[] = [];
  const problems: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    // blob: are the exported files, created in the page.
    if (url.protocol === "blob:" || url.protocol === "data:") return;
    requests.push(`${request.method()} ${url.origin}${url.pathname}`);
    if (request.url().includes(MARK) || request.postData() || request.method() !== "GET")
      problems.push(request.url());
  });
  page.on("websocket", (socket) => problems.push(socket.url()));
  page.on("console", (message) => message.type() === "error" && problems.push(message.text()));
  page.on("pageerror", (error) => problems.push(String(error)));
  await openDemo(page);
  await useEverything(page);
  expect(problems).toEqual([]);
  const files = /^GET http:\/\/localhost:4600\/open-transcriber\/(assets\/[\w.-]+|icon\.svg)?$/;
  expect(requests.filter((request) => !files.test(request))).toEqual([]);
});

test("once open, it works without internet", async ({ page, context }) => {
  await openDemo(page);
  // The code of the exports arrives shortly after the page opens, without having to export.
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(3000);
  await context.setOffline(true);
  await useEverything(page);
});

test("nothing is stored in the browser", async ({ page, context }) => {
  await openDemo(page);
  await useEverything(page);
  const stored = () =>
    page.evaluate(async () => {
      // The real sessionStorage (the page's is an in-memory copy only).
      const real = Object.getOwnPropertyDescriptor(Window.prototype, "sessionStorage");
      const session = real?.get?.call(window) as Storage | undefined;
      return {
        local: localStorage.length,
        session: session?.length ?? 0,
        databases: (await indexedDB.databases()).map((d) => d.name),
        caches: await caches.keys(),
        workers: (await navigator.serviceWorker.getRegistrations()).length,
      };
    });
  const nothing = { local: 0, session: 0, databases: [], caches: [], workers: 0 };
  expect(await stored()).toEqual(nothing);
  expect(await context.cookies()).toEqual([]);
  await openDemo(page);
  expect(await stored()).toEqual(nothing);
  await openTab(page, "Histórico");
  await page.getByLabel("Pesquisar").fill(MARK);
  await expect(page.getByText(/^Nenhum resultado/)).toBeVisible();
});

test("the page has its security policy, and the browser obeys it", async ({ page }) => {
  await openDemo(page);
  const policy = page.locator('head > meta[http-equiv="Content-Security-Policy"]');
  const csp = (await policy.getAttribute("content"))!;
  expect(csp).toContain("default-src 'none'");
  expect(csp).toContain("connect-src 'self'");
  expect(csp).toMatch(/script-src 'self' 'wasm-unsafe-eval';/);
  expect(csp).not.toContain("http");
  // Code written as text does not run, and nothing can be asked of another site: it is the policy
  // that refuses it, not the network.
  const blocked = await page.evaluate(async () => {
    const refused: string[] = [];
    document.addEventListener("securitypolicyviolation", (event) =>
      refused.push(event.effectiveDirective),
    );
    const script = document.createElement("script");
    script.textContent = "window.ranFromText = true";
    document.head.append(script);
    await fetch("https://example.com/").catch(() => {});
    await new Promise((done) => setTimeout(done, 100));
    return { ran: "ranFromText" in window, refused };
  });
  expect(blocked).toEqual({ ran: false, refused: ["script-src-elem", "connect-src"] });
});

test("the published files have no secrets, real services or source code", () => {
  const dist = path.resolve(__dirname, "../dist");
  const files = readdirSync(dist, { recursive: true, encoding: "utf8" });
  expect(files.filter((file) => /\.map$|\.env/.test(file))).toEqual([]);
  const example = files.filter((file) => /example-[\w-]+\.data$/.test(file));
  expect(example).toHaveLength(1);
  const database = gunzipSync(readFileSync(path.join(dist, example[0]!))).toString("utf8");
  // Proof that the sample database is really being read.
  expect(database.includes("cliente Norte")).toBe(true);
  const text = files
    .filter((file) => /\.(js|css|html)$/.test(file))
    .map((file) => readFileSync(path.join(dist, file), "utf8"))
    .concat(database)
    .join("\n");
  const secret =
    /railway\.(app|internal)|rlwy\.net|sentry\.io|recall\.ai\/api|api\.anthropic\.com|api\.resend\.com|amazonaws\.com|whsec_\w{8}|sk-ant-\w{4}|sk_live|\bre_[A-Za-z0-9]{20}|postgres(ql)?:\/\/\w+:\w+@|-----BEGIN [A-Z ]+-----[\s\\n]*[A-Za-z0-9+/]{40}/;
  expect(text.match(secret)?.[0]).toBeUndefined();
  // Only fictitious addresses.
  // In the database file, the byte after an address may read as one more letter (".testo").
  const emails = database.match(/[\w.+-]+@[a-z0-9][\w-]*(\.[\w-]+)+/gi) ?? [];
  expect(emails.length).toBeGreaterThan(5);
  expect([...new Set(emails)].filter((email) => !/\.test.?$/.test(email))).toEqual([]);
  for (const [name, value] of Object.entries(process.env))
    if (/SECRET|PASSWORD|TOKEN|_KEY|DATABASE_URL/.test(name) && value && value.length > 7)
      expect(text.includes(value), name).toBe(false);
});

test("no serious accessibility errors", async ({ page }) => {
  await openDemo(page);
  const problems: string[] = [];
  const analyse = async (screen: string) => {
    await page.waitForTimeout(700);
    const { violations } = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      // Known, in the app itself: the date button of the Calendar shows the week and is called
      // "Escolher data". The demo does not change the app's screens.
      .disableRules(["label-content-name-mismatch"])
      .analyze();
    for (const v of violations)
      if (v.impact === "serious" || v.impact === "critical")
        problems.push(`${screen}: ${v.id} (${v.nodes.map((n) => n.target.join(" ")).join(", ")})`);
  };
  for (const name of ["Histórico", "Tarefas", "Gestão", "Agenda"] as const) {
    await openTab(page, name);
    await analyse(name);
  }
  await openReview(page);
  await analyse("Reunião");
  expect(problems).toEqual([]);
});

test("the site includes the licence notices of the libraries and fonts", async ({ request }) => {
  const libraries = await (await request.get("library-licences.txt")).text();
  for (const name of ["react", "@electric-sql/pglite", "@prisma/client", "pdfkit", "docx"])
    expect(libraries).toContain(`## ${name} - `);
  const fonts = await (await request.get("licences.txt")).text();
  expect(fonts).toContain("The Inter Project Authors");
  expect(fonts).toContain("The JetBrains Mono Project Authors");
});
