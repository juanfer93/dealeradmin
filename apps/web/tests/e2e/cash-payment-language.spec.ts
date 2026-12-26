import { test, expect } from '../../../../e2e/test';

test('muestra y copia en español el pago cash de una conversación española', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/login');
  await page.fill('input[name="username"]', 'operator');
  await page.fill('input[name="password"]', 'test-password');
  await page.getByRole('button', { name: 'Ingresar' }).click();
  await expect(page).toHaveURL(/\/app$/);

  await page.getByRole('button', { name: /^Easterns Laurel(?:\s+En pausa)?\s+\d+$/ }).click();
  const row = page.locator('tr').filter({ hasText: 'Andres Felipe' });
  await expect(row).toContainText('Pagara en cash / de contado');
  await expect(row).not.toContainText('Pay in cash');

  await page.getByRole('button', { name: 'EN', exact: true }).click();
  await page.getByRole('button', { name: 'ES', exact: true }).click();
  await page.getByRole('button', { name: /^Easterns Laurel(?:\s+En pausa)?\s+\d+$/ }).click();
  await expect(row).toContainText('Pagara en cash / de contado');
  await page.screenshot({ path: 'output/screenshots/cash-payment-language.png', fullPage: true });
  await row.getByRole('button', { name: 'Copiar', exact: true }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain('Pagara en cash / de contado');
});
