import { expect, test } from "@playwright/test";

// Light theme only: `background` #F6F6F4 and logo in `primary` #182C54, also with the computer in
// dark mode or with "Dark" stored earlier in the browser.
const LIGHT = { background: "rgb(246, 246, 244)", primary: "rgb(24, 44, 84)" } as const;

test("the app stays light even with the computer in dark mode, with the design tokens", async ({
  browser,
}) => {
  for (const colorScheme of ["light", "dark"] as const) {
    const context = await browser.newContext({ colorScheme });
    const page = await context.newPage();
    await page.goto("/pt/entrar");
    await expect(page.locator("body")).toHaveCSS("background-color", LIGHT.background);
    // The logo square, above the sign-in card.
    await expect(page.locator("span[aria-hidden].bg-primary").first()).toHaveCSS(
      "background-color",
      LIGHT.primary,
    );
    await context.close();
  }
});

test("with Dark stored earlier in the browser, the app opens light", async ({ browser }) => {
  const context = await browser.newContext({ colorScheme: "dark" });
  const page = await context.newPage();
  await page.goto("/pt/entrar");
  // The value an old theme switcher left in the browser.
  await page.evaluate(() => localStorage.setItem("theme", "dark"));
  await page.reload();
  await expect(page.locator("body")).toHaveCSS("background-color", LIGHT.background);
  await expect(page.locator("html")).not.toHaveClass(/dark/);
  await context.close();
});

// The theme once changed when switching language after choosing Dark and signing out. It was never
// reproduced, so this test does not prove it would have caught it; it proves that the app now
// always stays light.
test("switching language on the sign-in screen keeps the light theme", async ({ browser }) => {
  const context = await browser.newContext({ colorScheme: "dark" });
  const page = await context.newPage();
  await page.goto("/pt/entrar");
  await page.evaluate(() => localStorage.setItem("theme", "dark"));
  await page.reload();
  await expect(page.locator("body")).toHaveCSS("background-color", LIGHT.background);
  await page.getByRole("group", { name: "Idioma" }).getByRole("button", { name: "EN" }).click();
  await expect(page).toHaveURL(/\/en\/sign-in$/);
  await expect(page.locator("body")).toHaveCSS("background-color", LIGHT.background);
  await page.getByRole("group", { name: "Language" }).getByRole("button", { name: "PT" }).click();
  await expect(page).toHaveURL(/\/pt\/entrar$/);
  await expect(page.locator("body")).toHaveCSS("background-color", LIGHT.background);
  await context.close();
});

test("with the computer in dark mode, the buttons keep the light colours", async ({ browser }) => {
  const context = await browser.newContext({ colorScheme: "dark" });
  const page = await context.newPage();
  // The demo needs no account; the Calendar has outline buttons ("Today").
  await page.goto("/pt/demo");
  await expect(page).toHaveURL(/\/pt\/agenda/, { timeout: 120_000 });
  // Outline: `background` (in the components' dark mode it would be `input` at 30%).
  await expect(page.getByRole("link", { name: "Hoje" })).toHaveCSS(
    "background-color",
    LIGHT.background,
  );
  await context.close();
});

test("the page opens without console errors", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.goto("/pt");
  await expect(page.getByText("transcriber", { exact: true })).toBeVisible();
  await page.goto("/en");
  await expect(page.getByText("transcriber", { exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});
