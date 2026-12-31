import { test, expect } from '../../../../e2e/test';

for (const language of ['es', 'en'] as const) {
  for (const mobile of [false, true]) {
    test(`muestra y copia asesor en ${language} (${mobile ? 'móvil' : 'escritorio'})`, async ({ page, context }) => {
      await context.grantPermissions(['clipboard-read', 'clipboard-write']);
      await page.setViewportSize(mobile ? { width: 390, height: 844 } : { width: 1280, height: 900 });
      const expected = language === 'en' ? 'Wants to talk with a salesperson' : 'Quiere hablar con un asesor';
      const stale = language === 'en' ? 'Quiere hablar con un asesor' : 'Wants to talk with a salesperson';
      await page.route('**/api/leads?*', async route => {
        const response = await route.fetch();
        const data = await response.json();
        for (const lead of data.leads ?? []) {
          if (lead.name === 'Andres Felipe') {
            lead.qualificationLanguage = language;
            lead.vehicleType = 'Quiere hablar con un asesor';
            lead.downPayment = null;
            lead.messageText = `Andres Felipe +15550001111 ${stale}.`;
          }
        }
        await route.fulfill({ response, json: data });
      });
      await page.goto('/login');
      await page.fill('input[name="username"]', 'operator');
      await page.fill('input[name="password"]', 'test-password');
      await page.getByRole('button', { name: 'Ingresar' }).click();
      await expect(page).toHaveURL(/\/app$/);
      await page.getByRole('button', { name: /^Easterns Laurel(?:\s+En pausa)?\s+\d+$/ }).click();
      const row = page.locator(mobile ? 'article' : 'tr').filter({ hasText: 'Andres Felipe' });
      await expect(row).toContainText(expected);
      await expect(row).not.toContainText(stale);
      await page.getByRole('button', { name: 'EN', exact: true }).click();
      await page.getByRole('button', { name: /^Easterns Laurel(?:\s+Paused)?\s+\d+$/ }).click();
      await expect(row).toContainText(expected);
      await expect(row).not.toContainText(stale);
      await page.getByRole('button', { name: 'ES', exact: true }).click();
      await page.getByRole('button', { name: /^Easterns Laurel(?:\s+En pausa)?\s+\d+$/ }).click();
      await expect(row).toContainText(expected);
      await row.getByRole('button', { name: 'Copiar', exact: true }).click();
      await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain(expected);
      await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).not.toContain(stale);
      await page.screenshot({ path: `output/screenshots/advisor-handoff-${language}-${mobile ? 'mobile' : 'desktop'}.png`, fullPage: true });
    });
  }
}
