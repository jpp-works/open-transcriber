import { readFile } from "node:fs/promises";
import { expect, type Page } from "@playwright/test";
import { E2E_OUTBOX } from "./constants";

export { DEVELOPER_EMAIL, PASSWORD, TEMP_PASSWORD } from "./passwords";
import { PASSWORD } from "./passwords";

type OutboxEmail = { kind: string; to: string; subject: string; text: string; sentAt: string };

async function readOutbox(): Promise<OutboxEmail[]> {
  try {
    const raw = await readFile(E2E_OUTBOX, "utf8");
    return raw
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as OutboxEmail);
  } catch {
    return [];
  }
}

/** How many emails of that type the person has already received (to wait for the next one). */
export async function countEmails(to: string, kind: string) {
  return (await readOutbox()).filter((e) => e.to === to && e.kind === kind).length;
}

/** Waits for email number `after + 1` of that type for that person. */
export async function waitForEmail(to: string, kind: string, after: number) {
  let found: OutboxEmail | undefined;
  await expect
    .poll(
      async () => {
        found = (await readOutbox()).filter((e) => e.to === to && e.kind === kind)[after];
        return Boolean(found);
      },
      { timeout: 15_000 },
    )
    .toBe(true);
  return found!;
}

export const codeFrom = (email: OutboxEmail) => email.subject.slice(0, 6);
export const linkFrom = (email: OutboxEmail) => email.text.match(/https?:\/\/\S+/)![0];

export async function fillSignIn(page: Page, email: string, password: string) {
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Entrar" }).click();
}

/**
 * Signs in with password and code. Returns the page already at its destination. `trust` decides
 * the "Trust this computer" box (on by default on screen).
 */
export async function signIn(
  page: Page,
  email: string,
  { password = PASSWORD, trust = false }: { password?: string; trust?: boolean } = {},
) {
  const before = await countEmails(email, "verificationCode");
  await page.goto("/pt/entrar");
  await fillSignIn(page, email, password);
  await expect(page).toHaveURL(/\/pt\/codigo$/);
  const code = codeFrom(await waitForEmail(email, "verificationCode", before));
  const trustBox = page.getByRole("checkbox", { name: /Confiar neste computador/ });
  if ((await trustBox.isChecked()) !== trust) await trustBox.click();
  await page.getByLabel("Código").fill(code);
  await page.getByRole("button", { name: "Verificar" }).click();
  // Waits for verification to finish and the session to exist.
  await expect(page).not.toHaveURL(/\/codigo$/);
}

/** Sign out from the profile menu. */
export async function signOut(page: Page) {
  await page.getByRole("button", { name: "Perfil" }).click();
  await page.getByRole("button", { name: "Sair" }).click();
  await expect(page).toHaveURL(/\/pt\/entrar$/);
}

/** The form's error message (Next has another "alert": the page announcer). */
export const formError = (page: Page) => page.locator("form p[role=alert]");

/** Elements that overflow their card and the page's sideways scroll (widths). */
export async function measure(page: Page) {
  return page.evaluate(() => {
    const overflowing: string[] = [];
    document.querySelectorAll("section, form, [data-card]").forEach((card) => {
      const box = card.getBoundingClientRect();
      card.querySelectorAll("*").forEach((el) => {
        const r = el.getBoundingClientRect();
        // Invisible elements do not count: screen-reader only (1 px, clipped) or native controls
        // hidden by Radix (transparent).
        const style = getComputedStyle(el);
        // Inside a sideways scrolling zone (the grid in a narrow window) the content may be wider:
        // it is the zone that stays inside the card.
        let scroller = el.parentElement;
        while (
          scroller &&
          scroller !== card &&
          getComputedStyle(scroller).overflowX === "visible"
        ) {
          scroller = scroller.parentElement;
        }
        if (scroller && scroller !== card) return;
        const hidden =
          style.opacity === "0" ||
          style.clip.startsWith("rect(0") ||
          (r.width <= 1 && r.height <= 1);
        if (!hidden && r.width > 0 && (r.right > box.right + 0.5 || r.left < box.left - 0.5)) {
          overflowing.push(`${el.tagName} ${(el.textContent ?? "").slice(0, 30)}`);
        }
      });
    });
    return {
      overflowing,
      sideScroll: document.documentElement.scrollWidth > window.innerWidth,
    };
  });
}
