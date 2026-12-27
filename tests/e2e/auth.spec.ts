import { expect, test } from "@playwright/test";
import { EMAIL_DOMAIN, OTHER_COMPANY } from "@/prisma/seed/example-company";
import { SHORT_PASSWORD_DOMAIN, SUSPENDED_DOMAIN } from "./constants";
import { SHORT_PASSWORD } from "./passwords";
import {
  DEVELOPER_EMAIL,
  PASSWORD,
  TEMP_PASSWORD,
  codeFrom,
  countEmails,
  fillSignIn,
  formError,
  linkFrom,
  signIn,
  signOut,
  waitForEmail,
} from "./helpers";

// The sign-in flows, on the seeded test database. In series: several tests share the outbox and
// change the state of the accounts. Each test uses a different person, because a new sign-in
// cancels their previous code.
test.describe.configure({ mode: "serial" });

const at = (name: string) => `${name}@${EMAIL_DOMAIN}`;
const PAULO = `${OTHER_COMPANY.admin.email}@${OTHER_COMPANY.domain}`;

test.describe("sign in", () => {
  test("password, 6-digit code and sign out", async ({ page }) => {
    const email = at("joana.faria");
    const before = await countEmails(email, "verificationCode");
    await page.goto("/pt/entrar");
    await fillSignIn(page, email, PASSWORD);

    await expect(page).toHaveURL(/\/pt\/codigo$/);
    await expect(page.getByText(`j•••@${EMAIL_DOMAIN}`)).toBeVisible();
    const code = codeFrom(await waitForEmail(email, "verificationCode", before));

    await page.getByLabel("Código").fill(code === "000000" ? "111111" : "000000");
    await page.getByRole("button", { name: "Verificar" }).click();
    await expect(formError(page)).toContainText("Código incorreto");

    await page.getByLabel("Código").fill(code);
    await page.getByRole("button", { name: "Verificar" }).click();
    await expect(page).toHaveURL(/\/pt\/agenda$/);
    await expect(page.getByTestId("session-company")).toHaveText("Empresa Exemplo, Lda.");

    await signOut(page);
    await page.goto("/pt/agenda");
    await expect(page).toHaveURL(/\/pt\/entrar$/);
  });

  test("with a session, sign-in and the root lead straight to each person's screen", async ({
    page,
  }) => {
    await signIn(page, at("tiago.moreira"));
    await expect(page).toHaveURL(/\/pt\/agenda$/);
    await page.goto("/pt/entrar");
    await expect(page).toHaveURL(/\/pt\/agenda$/);
    await page.goto("/");
    await expect(page).toHaveURL(/\/pt\/agenda$/);
  });

  test("trust this computer: the second time it does not ask for a code", async ({ page }) => {
    await signIn(page, at("sofia.rocha"), { trust: true });
    await expect(page).toHaveURL(/\/pt\/agenda$/);
    await signOut(page);

    await fillSignIn(page, at("sofia.rocha"), PASSWORD);
    await expect(page).toHaveURL(/\/pt\/agenda$/);
  });

  test("without trusting the computer, it asks for a code again", async ({ page }) => {
    await signIn(page, at("rui.almeida"), { trust: false });
    await expect(page).toHaveURL(/\/pt\/agenda$/);
    await signOut(page);

    await fillSignIn(page, at("rui.almeida"), PASSWORD);
    await expect(page).toHaveURL(/\/pt\/codigo$/);
  });

  test("two sign-ins in a row in the same browser: the code goes to the right person", async ({
    page,
  }) => {
    // Regression: the old 2FA cookie made the code go to the previous person.
    await page.goto("/pt/entrar");
    await fillSignIn(page, at("joana.faria"), PASSWORD);
    await expect(page).toHaveURL(/\/pt\/codigo$/);
    const joanaBefore = await countEmails(at("joana.faria"), "verificationCode");

    const ruiBefore = await countEmails(at("rui.almeida"), "verificationCode");
    await page.goto("/pt/entrar");
    await fillSignIn(page, at("rui.almeida"), PASSWORD);
    await expect(page).toHaveURL(/\/pt\/codigo$/);
    await expect(page.getByText(`r•••@${EMAIL_DOMAIN}`)).toBeVisible();

    const code = codeFrom(await waitForEmail(at("rui.almeida"), "verificationCode", ruiBefore));
    expect(await countEmails(at("joana.faria"), "verificationCode")).toBe(joanaBefore);
    await page.getByLabel("Código").fill(code);
    await page.getByRole("button", { name: "Verificar" }).click();
    await expect(page).toHaveURL(/\/pt\/agenda$/);
  });

  test("in English: translated screens and URLs; the person's stored language wins", async ({
    page,
  }) => {
    const before = await countEmails(PAULO, "verificationCode");
    await page.goto("/en/sign-in");
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
    await page.getByLabel("Email", { exact: true }).fill(PAULO);
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/en\/code$/);
    await expect(page.getByRole("heading", { name: "Enter the code" })).toBeVisible();
    const code = codeFrom(await waitForEmail(PAULO, "verificationCode", before));
    await page.getByLabel("Code").fill(code);
    await page.getByRole("button", { name: "Verify" }).click();
    // Paulo has Portuguese stored: the sign-in screen in English does not change it.
    await expect(page).toHaveURL(/\/pt\/agenda$/);
    await expect(page.getByTestId("session-company")).toHaveText(OTHER_COMPANY.name);
  });
});

test.describe("accounts that cannot sign in", () => {
  test("inactive account", async ({ page }) => {
    await page.goto("/pt/entrar");
    await fillSignIn(page, at("luis.pires"), PASSWORD);
    await expect(formError(page)).toContainText("Esta conta está desativada");
    await expect(page).toHaveURL(/\/pt\/entrar$/);
  });

  test("suspended company", async ({ page }) => {
    await page.goto("/pt/entrar");
    await fillSignIn(page, `rui.almeida@${SUSPENDED_DOMAIN}`, PASSWORD);
    await expect(formError(page)).toContainText("O acesso a esta empresa está suspenso");
  });

  test("a wrong password does not reveal whether the account exists", async ({ page }) => {
    await page.goto("/pt/entrar");
    await fillSignIn(page, at("ninguem"), PASSWORD);
    await expect(formError(page)).toHaveText("Email ou password incorretos.");
  });

  test("5 wrong passwords lock the email, even with the right one next", async ({ page }) => {
    // Marta is locked for 15 minutes: no other test uses her.
    await page.goto("/pt/entrar");
    for (let i = 0; i < 5; i++) {
      await fillSignIn(page, at("marta.silva"), "errada-123");
      await expect(formError(page)).toHaveText("Email ou password incorretos.");
    }
    await fillSignIn(page, at("marta.silva"), PASSWORD);
    await expect(formError(page)).toContainText("Demasiadas tentativas falhadas");
  });

  test("the code screen, without a pending sign-in, goes back to sign-in", async ({ page }) => {
    await page.goto("/pt/codigo");
    await expect(page).toHaveURL(/\/pt\/entrar$/);
  });
});

test.describe("first access", () => {
  test("the temporary password forces choosing a new one; the account becomes active", async ({
    page,
  }) => {
    const email = at("ines.carvalho");
    await signIn(page, email, { password: TEMP_PASSWORD });
    await expect(page).toHaveURL(/\/pt\/nova-password$/);
    await expect(page.getByRole("heading", { name: "Defina a sua password" })).toBeVisible();
    // The password manager knows which account the new password belongs to.
    await expect(page.locator('input[name="username"][autocomplete="username"]')).toHaveValue(
      email,
    );

    // Without choosing the password there is no access to the app.
    await page.goto("/pt/agenda");
    await expect(page).toHaveURL(/\/pt\/nova-password$/);

    const save = page.getByRole("button", { name: "Guardar e entrar" });
    await page.getByLabel("Nova password").fill("curta");
    await expect(save).toBeDisabled();
    await page.getByLabel("Nova password").fill("InesNova2026");
    await page.getByLabel("Confirmar password").fill("InesNova2026");
    await expect(page.getByText("Pelo menos 12 caracteres")).toHaveClass(/text-success/);
    await save.click();

    await expect(page).toHaveURL(/\/pt\/agenda$/);
    await page.getByRole("button", { name: "Perfil" }).click();
    await expect(page.getByRole("dialog", { name: "Perfil" })).toContainText("Inês Carvalho");
  });
});

test.describe("password from before the 12-character rule", () => {
  test("anyone signing in with a shorter password chooses another before entering the app", async ({
    page,
    browser,
  }) => {
    const email = `rui.almeida@${SHORT_PASSWORD_DOMAIN}`;
    // Another session opened before, in another browser: ends when the password changes.
    const other = await browser.newPage();
    await signIn(other, email, { password: SHORT_PASSWORD });
    await signIn(page, email, { password: SHORT_PASSWORD });
    await expect(page).toHaveURL(/\/pt\/nova-password$/);
    await expect(
      page.getByText(
        "As passwords passam a ter pelo menos 12 caracteres. Escolha uma password nova.",
      ),
    ).toBeVisible();
    await expect(page.getByText("É o seu primeiro acesso.")).toHaveCount(0);

    // Without choosing the new password there is no access to the app.
    await page.goto("/pt/agenda");
    await expect(page).toHaveURL(/\/pt\/nova-password$/);

    const save = page.getByRole("button", { name: "Guardar e entrar" });
    await page.getByLabel("Nova password").fill("RuiNova2026");
    await page.getByLabel("Confirmar password").fill("RuiNova2026");
    await expect(save).toBeDisabled();
    // A password that has already appeared in a data breach is rejected.
    await page.getByLabel("Nova password").fill("Password1234!");
    await page.getByLabel("Confirmar password").fill("Password1234!");
    await save.click();
    await expect(formError(page)).toHaveText(
      "Esta password já apareceu numa fuga de dados noutro site. Escolha outra.",
    );
    await expect(page).toHaveURL(/\/pt\/nova-password$/);

    await page.getByLabel("Nova password").fill("RuiNova2026!");
    await page.getByLabel("Confirmar password").fill("RuiNova2026!");
    await save.click();
    await expect(page).toHaveURL(/\/pt\/agenda$/);
    await other.goto("/pt/agenda");
    await expect(other).toHaveURL(/\/pt\/entrar$/);
    await other.close();

    // With the new password it goes straight in.
    await signOut(page);
    await signIn(page, email, { password: "RuiNova2026!" });
    await expect(page).toHaveURL(/\/pt\/agenda$/);
  });
});

test.describe("recover password", () => {
  test("single-use link: set the new one, sign in with it, and the link stops working", async ({
    page,
  }) => {
    const email = at("tiago.moreira");
    const before = await countEmails(email, "resetPassword");
    await page.goto("/pt/recuperar");
    await page.getByLabel("Email", { exact: true }).fill(email);
    await page.getByRole("button", { name: "Enviar link" }).click();
    await expect(page.getByRole("heading", { name: "Verifique o seu email" })).toBeVisible();

    const link = linkFrom(await waitForEmail(email, "resetPassword", before));
    await page.goto(link);
    await expect(page).toHaveURL(/\/pt\/repor-password\?token=/);
    await page.getByLabel("Nova password").fill("TiagoNova2026");
    await page.getByLabel("Confirmar password").fill("TiagoNova2026");
    await page.getByRole("button", { name: "Guardar password" }).click();
    await expect(page.getByRole("heading", { name: "Password definida" })).toBeVisible();

    await signIn(page, email, { password: "TiagoNova2026" });
    await expect(page).toHaveURL(/\/pt\/agenda$/);

    await page.goto(link);
    await expect(page.getByRole("heading", { name: "Link inválido" })).toBeVisible();
  });

  test("the answer is the same for an email that does not exist, and no email goes out", async ({
    page,
  }) => {
    await page.goto("/pt/recuperar");
    await page.getByLabel("Email", { exact: true }).fill(at("ninguem"));
    await page.getByRole("button", { name: "Enviar link" }).click();
    await expect(page.getByRole("heading", { name: "Verifique o seu email" })).toBeVisible();
    expect(await countEmails(at("ninguem"), "resetPassword")).toBe(0);
  });

  test("the 4th request in the same hour shows the notice, whether or not the account exists", async ({
    page,
  }) => {
    // No account, and another email on each retry (CI): the count lasts 1 hour.
    const email = at(`pedidos-a-mais-${test.info().retry}`);
    for (let i = 0; i < 4; i++) {
      await page.goto("/pt/recuperar");
      await page.getByLabel("Email", { exact: true }).fill(email);
      await page.getByRole("button", { name: "Enviar link" }).click();
      if (i < 3) {
        await expect(page.getByRole("heading", { name: "Verifique o seu email" })).toBeVisible();
      }
    }
    await expect(formError(page)).toHaveText(
      "Já pediu vários links. Use o último email que recebeu ou tente daqui a 1 hora.",
    );
  });
});

test.describe("isolation between companies and roles", () => {
  test("each person only sees their own company", async ({ browser }) => {
    const joana = await browser.newPage();
    await signIn(joana, at("joana.faria"));
    await expect(joana.getByTestId("session-company")).toHaveText("Empresa Exemplo, Lda.");

    const paulo = await browser.newPage();
    await signIn(paulo, PAULO);
    await expect(paulo.getByTestId("session-company")).toHaveText(OTHER_COMPANY.name);

    await joana.close();
    await paulo.close();
  });

  test("another role's area redirects, without showing the content", async ({ browser }) => {
    const member = await browser.newPage();
    await signIn(member, at("rui.almeida"));
    await member.goto("/pt/developer");
    await expect(member).toHaveURL(/\/pt\/agenda$/);

    const developer = await browser.newPage();
    await signIn(developer, DEVELOPER_EMAIL);
    await expect(developer).toHaveURL(/\/pt\/developer$/);
    await developer.goto("/pt/agenda");
    await expect(developer).toHaveURL(/\/pt\/developer$/);
    await expect(developer.getByTestId("session-company")).toHaveCount(0);

    await member.close();
    await developer.close();
  });
});
