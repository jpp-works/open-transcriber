import { execSync } from "node:child_process";
import { expect, type Page, test } from "@playwright/test";
import { E2E_DOMAINS } from "./constants";
import {
  codeFrom,
  countEmails,
  fillSignIn,
  formError,
  linkFrom,
  PASSWORD,
  signIn,
  waitForEmail,
} from "./helpers";

// Per-person sign-in code limit. Each test locks its own account: they are people from the company
// of the CSP test, which only uses Rui.
const at = (name: string) => `${name}@${E2E_DOMAINS.csp}`;

/** Account without a lock: on a retry (CI), the previous attempt left it locked. */
function unlocked(name: string) {
  const email = at(name);
  if (test.info().retry > 0) {
    execSync(`pnpm exec tsx tests/e2e/unlock-code.mts ${email}`, { stdio: "inherit" });
  }
  return email;
}

/** Right password and waiting for the code. */
async function startSignIn(page: Page, email: string) {
  const before = await countEmails(email, "verificationCode");
  await page.goto("/pt/entrar");
  await fillSignIn(page, email, PASSWORD);
  await expect(page).toHaveURL(/\/pt\/codigo$/);
  return codeFrom(await waitForEmail(email, "verificationCode", before));
}

async function verify(page: Page, code: string) {
  await page.getByLabel("Código").fill(code);
  const answered = page.waitForResponse((r) => r.request().method() === "POST");
  await page.getByRole("button", { name: "Verificar" }).click();
  await answered;
}

/** Spends the 5 attempts with wrong codes. */
async function failFiveTimes(page: Page, code: string) {
  for (let i = 0; i < 5; i++) {
    await verify(page, code === "000000" ? "111111" : "000000");
    await expect(formError(page)).toContainText("Código incorreto");
  }
}

test("5 wrong codes lock it, even with the right one next or signing in again", async ({
  page,
}) => {
  const marta = unlocked("marta.silva");
  const code = await startSignIn(page, marta);
  await failFiveTimes(page, code);
  await verify(page, code);
  await expect(formError(page)).toContainText("Tente outra vez daqui a 15 minutos");

  // Signing in again does not reset the attempts, and no other code goes out.
  const sent = await countEmails(marta, "verificationCode");
  await page.goto("/pt/entrar");
  await fillSignIn(page, marta, PASSWORD);
  await expect(formError(page)).toContainText("Tente outra vez daqui a 15 minutos");
  await expect(page).toHaveURL(/\/pt\/entrar$/);
  expect(await countEmails(marta, "verificationCode")).toBe(sent);
});

test("the 5th code requested in 10 minutes is rejected right at sign-in", async ({ page }) => {
  const sofia = unlocked("sofia.rocha");
  for (let i = 0; i < 4; i++) await startSignIn(page, sofia);
  await page.goto("/pt/entrar");
  await fillSignIn(page, sofia, PASSWORD);
  await expect(formError(page)).toContainText("Demasiadas tentativas seguidas");
  await expect(page).toHaveURL(/\/pt\/entrar$/);
});

test("anyone locked out sets a new password by email and signs in", async ({ page }) => {
  const tiago = unlocked("tiago.moreira");
  await failFiveTimes(page, await startSignIn(page, tiago));

  const before = await countEmails(tiago, "resetPassword");
  await page.goto("/pt/recuperar");
  await page.getByLabel("Email", { exact: true }).fill(tiago);
  await page.getByRole("button", { name: "Enviar link" }).click();
  await page.goto(linkFrom(await waitForEmail(tiago, "resetPassword", before)));
  await page.getByLabel("Nova password").fill("TiagoNova2026");
  await page.getByLabel("Confirmar password").fill("TiagoNova2026");
  await page.getByRole("button", { name: "Guardar password" }).click();
  await expect(page.getByRole("heading", { name: "Password definida" })).toBeVisible();

  await signIn(page, tiago, { password: "TiagoNova2026" });
  await expect(page).toHaveURL(/\/pt\/agenda$/);
});
