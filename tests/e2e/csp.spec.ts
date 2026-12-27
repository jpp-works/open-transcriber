import { expect, test, type Page } from "@playwright/test";
import { E2E_DOMAINS } from "./constants";
import { signIn } from "./helpers";

// Content-Security-Policy in report-only mode. The browser fires "securitypolicyviolation" even
// without blocking: everything is collected in a list and, at the end, the list must be empty (the
// policy fits the app as it is).

const at = (name: string) => `${name}@${E2E_DOMAINS.csp}`;

/**
 * Each violation goes to the test side right away (it survives page changes, including sign-in and
 * the History reloads).
 */
async function watchViolations(page: Page) {
  const seen: string[] = [];
  await page.exposeFunction("__cspViolation", (text: string) => seen.push(text));
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (e) => {
      (window as unknown as { __cspViolation: (t: string) => void }).__cspViolation(
        `${e.effectiveDirective} ${e.blockedURI} em ${location.pathname}`,
      );
    });
  });
  return seen;
}

test("every response carries the CSP in report-only mode", async ({ request }) => {
  for (const path of ["/pt", "/pt/entrar", "/robots.txt"]) {
    const response = await request.get(path);
    const csp = response.headers()["content-security-policy-report-only"] ?? "";
    expect(csp, path).toContain("default-src 'self'");
    expect(csp, path).toContain("report-uri /api/csp-report");
    expect(response.headers()["content-security-policy"], path).toBeUndefined();
  }
});

test("going through the app gives no CSP violation", async ({ page }) => {
  test.setTimeout(120_000);
  const seen = await watchViolations(page);

  await page.goto("/pt");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.getByRole("button", { name: "EN", exact: true }).click();
  await expect(page).toHaveURL(/\/en$/);

  await signIn(page, at("rui.almeida"));
  await expect(page).toHaveURL(/\/pt\/agenda/);

  // A meeting recorded by the simulated assistant (12 s) and its summary.
  await page
    .getByLabel("Enviar assistente para uma reunião agora")
    .fill("https://teams.microsoft.com/l/meetup-join/19%3ameeting_csp%40thread.v2/0");
  await page.getByRole("button", { name: "Enviar assistente" }).click();
  await page.goto("/pt/historico");
  const row = page.getByTestId("history-meeting").first();
  await expect(async () => {
    await page.reload();
    await expect(row).toContainText("Pronto", { timeout: 1000 });
  }).toPass({ timeout: 60_000 });
  await row.click();
  await expect(page).toHaveURL(/\/pt\/reunioes\//);

  await page.goto("/pt/gestao");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

  await page.getByRole("button", { name: "Perfil" }).click();
  await page.getByRole("button", { name: "Ver tutorial" }).click();
  await expect(page.locator(".driver-popover")).toBeVisible();

  expect(seen).toEqual([]);
});

test("a report reaches the reports endpoint and is accepted", async ({ request }) => {
  const response = await request.post("/api/csp-report", {
    headers: { "Content-Type": "application/csp-report" },
    data: JSON.stringify({
      "csp-report": { "effective-directive": "img-src", "blocked-uri": "https://x.example/a" },
    }),
  });
  expect(response.status()).toBe(204);
});

test("the reports endpoint rejects large bodies and anything that is not JSON", async ({
  request,
}) => {
  const big = await request.post("/api/csp-report", {
    headers: { "Content-Type": "application/csp-report" },
    data: "x".repeat(20_000),
  });
  expect(big.status()).toBe(413);
  const notJson = await request.post("/api/csp-report", {
    headers: { "Content-Type": "application/csp-report" },
    data: "não é json",
  });
  expect(notJson.status()).toBe(400);
});
