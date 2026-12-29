import { test, expect } from './test';

test('Arlington ventas has its own queue and keeps manual leads separate from the original dealer', async ({ page }) => {
  await page.goto('/login');
  await page.locator('input[name="username"]').fill('operator');
  await page.locator('input[name="password"]').fill('test-password');
  await page.getByRole('button', { name: 'Ingresar', exact: true }).click();
  await expect(page).toHaveURL(/\/app$/);

  await page.getByRole('button', { name: /^Arlington Woodbridge ventas\s+\d+$/ }).click();
  await page.getByRole('button', { name: /Agregar lead manual/i }).click();
  const modal = page.getByRole('dialog', { name: 'Agregar lead manual' });
  await modal.getByLabel(/Nombre completo/).fill('Cliente Ventas QA');
  await modal.getByLabel(/Teléfono móvil/).fill('2025550147');
  await modal.getByLabel(/Tipo de vehículo/).fill('SUV');
  await modal.getByRole('button', { name: 'Agregar lead', exact: true }).click();
  await expect(modal).not.toBeVisible();
  await expect(page.locator('tr').filter({ hasText: 'Cliente Ventas QA' })).toBeVisible();

  await page.getByRole('button', { name: /^Arlington Motors of Woodbridge\s+\d+$/ }).click();
  await expect(page.locator('tr').filter({ hasText: 'Cliente Ventas QA' })).toHaveCount(0);
  await page.getByRole('button', { name: /^Arlington Woodbridge ventas\s+\d+$/ }).click();
  await expect(page.locator('tr').filter({ hasText: 'Cliente Ventas QA' })).toBeVisible();
});
