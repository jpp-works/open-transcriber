import { expect, test } from "@playwright/test";
import { E2E_DOMAINS } from "./constants";
import { signIn } from "./helpers";

// Loading and waiting: nothing until 300 ms; then skeletons and the 2 px bar. The top bar never
// moves.
const at = (name: string) => `${name}@${E2E_DOMAINS.loading}`;

test("the navigation bar only appears if the page takes over 300 ms", async ({ page }) => {
  // History (including prefetching) takes 4 s to arrive from the server.
  await page.route(/\/pt\/historico/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 4_000));
    await route.continue().catch(() => {});
  });
  await signIn(page, at("rui.almeida"));
  await expect(page).toHaveURL(/\/pt\/agenda$/);
  const bar = page.locator('[data-slot="navigation-progress"]');
  // The real bar (the skeleton is also a <header>): wait for the avatar.
  await expect(page.getByRole("button", { name: "Perfil" })).toBeVisible();
  const topBar = page.locator("header:visible");
  const before = await topBar.boundingBox();

  await page.getByRole("link", { name: "Histórico" }).click();
  await expect(bar).toHaveCount(1);
  // Still invisible in the first 300 ms...
  expect(Number(await bar.evaluate((el) => getComputedStyle(el).opacity))).toBe(0);
  // ...and then visible, 2 px high.
  await expect(bar).toHaveCSS("opacity", "1");
  await expect(bar).toHaveCSS("height", "2px");
  // The top bar does not move while waiting.
  expect(await topBar.boundingBox()).toEqual(before);

  await expect(page).toHaveURL(/\/pt\/historico$/, { timeout: 10_000 });
  await expect(page.getByRole("heading", { name: "Histórico" })).toBeVisible();
  await expect(bar).toHaveCount(0);
});

test("a fast navigation does not show the bar", async ({ page }) => {
  await signIn(page, at("joana.faria"));
  await page.evaluate(() => {
    const w = window as unknown as { seen: boolean };
    w.seen = false;
    new MutationObserver(() => {
      const bar = document.querySelector('[data-slot="navigation-progress"]');
      if (bar && getComputedStyle(bar).opacity !== "0") w.seen = true;
    }).observe(document.body, { childList: true, subtree: true, attributes: true });
  });
  await page.getByRole("link", { name: "Tarefas" }).click();
  await expect(page).toHaveURL(/\/pt\/tarefas$/);
  await expect(page.getByRole("heading", { name: "Tarefas" })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { seen: boolean }).seen)).toBe(false);
});

test("skeletons only appear at 300 ms", async ({ page }) => {
  await page.goto("/pt/entrar");
  const opacityAt = (ms: number) =>
    page.evaluate(async (wait) => {
      const el = document.createElement("div");
      el.dataset.slot = "skeleton";
      el.className = "animate-skeleton h-4 w-10";
      document.body.append(el);
      await new Promise((resolve) => setTimeout(resolve, wait));
      const opacity = Number(getComputedStyle(el).opacity);
      el.remove();
      return opacity;
    }, ms);
  expect(await opacityAt(100)).toBe(0);
  expect(await opacityAt(600)).toBe(1);
});

test('with "reduce motion", animations are off', async ({ browser }) => {
  const context = await browser.newContext({ reducedMotion: "reduce" });
  const page = await context.newPage();
  await page.goto("/pt/entrar");
  const duration = await page.evaluate(() => {
    const el = document.createElement("div");
    el.className = "animate-skeleton h-4 w-10";
    document.body.append(el);
    return getComputedStyle(el).animationDuration;
  });
  expect(duration.split(",").every((d) => parseFloat(d) < 0.001)).toBe(true);
  await context.close();
});
