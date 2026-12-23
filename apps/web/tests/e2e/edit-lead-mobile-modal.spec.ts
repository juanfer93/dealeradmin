import { expect, test } from '@playwright/test';

test('keeps the edit actions visible when the mobile keyboard reduces the viewport', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('**/api/auth/session', (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ authenticated: true }),
  }));
  await page.route('**/api/leads?*', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      dealers: [{ id: 'dealer-1', code: 'TEST', name: 'Test dealer', pendingCount: 1 }],
      leads: [{
        id: 'lead-1', dealerId: 'dealer-1', dealerName: 'Test dealer', name: 'Mobile Buyer',
        phone: '+15551234567', vehicleType: 'Tacoma', downPayment: '', status: 'pending',
        messageText: 'Mobile Buyer wants a Tacoma.', createdAt: '2026-12-23T10:00:00Z',
      }],
      wroteAgainCount: 0,
    }),
  }));
  let savedDownPayment = '';
  await page.route('**/api/leads/lead-1', async (route) => {
    savedDownPayment = (route.request().postDataJSON() as { down_payment: string }).down_payment;
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
  });

  await page.goto('/app');
  await page.getByRole('button', { name: 'Editar: Mobile Buyer' }).click();
  const dialog = page.getByRole('dialog', { name: 'Editar lead' });
  await expect(dialog).toBeVisible();
  await expect(page.getByLabel('Down payment')).toHaveCSS('font-size', '16px');
  await page.getByLabel('Down payment').fill('$1,500');

  // Chromium's mobile emulation has no software keyboard. Recreate the
  // visual viewport reported by Safari while its keyboard is open.
  await page.evaluate(() => {
    const viewport = window.visualViewport;
    if (!viewport) throw new Error('VisualViewport is unavailable');
    Object.defineProperties(viewport, {
      height: { configurable: true, value: 420 },
      offsetTop: { configurable: true, value: 120 },
    });
    viewport.dispatchEvent(new Event('resize'));
  });

  const save = dialog.getByRole('button', { name: 'Guardar cambios' });
  await expect(dialog.getByRole('heading', { name: 'Editar lead' })).toBeVisible();
  await expect.poll(async () => {
    const box = await save.boundingBox();
    return box ? box.y + box.height : Infinity;
  }).toBeLessThanOrEqual(540);
  await dialog.getByLabel('Documentos disponibles').fill('Prueba de ingresos');
  await expect(save).toBeVisible();
  await save.click();
  await expect(dialog).toHaveCount(0);
  expect(savedDownPayment).toBe('$1,500');
});
