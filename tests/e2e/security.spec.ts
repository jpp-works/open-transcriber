import { expect, test } from "@playwright/test";
import { E2E_DOMAINS, TUTORIAL_DOMAIN } from "./constants";
import { PASSWORD, signIn, signOut, TEMP_PASSWORD } from "./helpers";

test("pages and the API carry the security headers", async ({ request }) => {
  for (const path of ["/pt", "/api/health"]) {
    const response = await request.get(path);
    const headers = response.headers();
    expect(headers["strict-transport-security"]).toBe("max-age=63072000; includeSubDomains");
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["x-frame-options"]).toBe("DENY");
    expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
    expect(headers["permissions-policy"]).toBe("camera=(), microphone=(), geolocation=()");
  }
});

test("anyone who still has to change their password cannot use the app's routes", async ({
  page,
}) => {
  // Inês is still on her first access (temporary password).
  await signIn(page, `ines.carvalho@${TUTORIAL_DOMAIN}`, { password: TEMP_PASSWORD });
  await expect(page).toHaveURL(/\/pt\/nova-password$/);
  // With a half-way session, exporting answers as if there were no session (401), not as a
  // non-existent meeting (404, the answer for those who have chosen their password).
  const response = await page.request.get("/api/meetings/qualquer/export?formato=pdf");
  expect(response.status()).toBe(401);
});

test("nobody changes their own name outside Admin (the name gives access to meetings)", async ({
  page,
}) => {
  // Tiago from the loading test's company (which only uses Joana and Rui).
  await signIn(page, `tiago.moreira@${E2E_DOMAINS.loading}`);
  // The same name they already have: if the path were open, nothing would change anyway.
  const response = await page.request.post("/api/auth/update-user", {
    data: { name: "Tiago Moreira" },
    headers: { origin: new URL(page.url()).origin },
  });
  expect(response.status()).toBe(404);
});

test("nobody turns off the emailed code, not even with a session and the right password", async ({
  page,
}) => {
  // Sofia from the loading test's company (which only uses Joana and Rui).
  const sofia = `sofia.rocha@${E2E_DOMAINS.loading}`;
  await signIn(page, sofia);
  for (const path of ["/api/auth/two-factor/disable", "/api/auth/two-factor/disable/"]) {
    const response = await page.request.post(path, {
      data: { password: PASSWORD },
      headers: { origin: new URL(page.url()).origin },
    });
    expect(response.status()).toBe(404);
  }
  // On signing in again the code is still requested (signIn waits for the code screen).
  await signOut(page);
  await signIn(page, sofia);
});
