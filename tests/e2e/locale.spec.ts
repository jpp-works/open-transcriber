import { expect, test } from "@playwright/test";

// Without a session the root opens the landing page and not sign-in. The language still follows the
// browser.
test("the root follows the browser language and, without a session, opens the landing page", async ({
  browser,
}) => {
  for (const [browserLocale, expected, lang] of [
    ["pt-PT", "/pt", "pt-PT"],
    ["en-US", "/en", "en-US"],
  ]) {
    const context = await browser.newContext({ locale: browserLocale });
    const page = await context.newPage();
    await page.goto("/");
    await expect(page).toHaveURL(new RegExp(`${expected}$`));
    await expect(page.locator("html")).toHaveAttribute("lang", lang);
    await context.close();
  }
});

test("a language that does not exist gives 404", async ({ page }) => {
  const response = await page.goto("/fr");
  expect(response?.status()).toBe(404);
});
