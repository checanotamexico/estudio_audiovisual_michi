import { expect, test } from "@playwright/test";

test("shows the Michinoticiero studio foundation screen", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /La redacción y el estudio/i })).toBeVisible();
  await expect(page.getByText(/Ningún contenido se publica/i)).toBeVisible();
});
