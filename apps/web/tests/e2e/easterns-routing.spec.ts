import { expect, test } from '../../../../e2e/test';

test.describe('Easterns routing, reasignación y copia a dealer activo', () => {
  test.afterEach(async ({ request }) => {
    const webPort = process.env.E2E_WEB_PORT || '3000';
    const response = await request.post(`http://127.0.0.1:${webPort}/api/test/reset`);
    expect(response.ok()).toBeTruthy();
  });

  test.beforeEach(async ({ context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  });

  test('conserva el pago al reasignar desde Laurel y copiar a un dealer activo', async ({ page }) => {
    await page.goto('/login');
    await page.fill('input[name="username"]', 'operator');
    await page.fill('input[name="password"]', 'test-password');
    await page.getByRole('button', { name: 'Ingresar' }).click();
    await expect(page).toHaveURL(/\/app$/);

    await page.getByRole('button', { name: /^Easterns Laurel(?:\s+En pausa)?\s+\d+$/ }).click();
    const laurelRow = page.locator('tr').filter({ hasText: 'Andres Felipe' });
    await expect(laurelRow).toBeVisible();
    await expect(laurelRow).toContainText(/(?:Pay in cash|Pagara en cash \/ de contado)/);
    await page.screenshot({ path: 'output/screenshots/day5-easterns-laurel-cash.png', fullPage: true });

    const reassignment = laurelRow.getByLabel('Asignar a dealer activo');
    await expect(reassignment.locator('option', { hasText: 'Easterns Sterling' })).toHaveCount(0);
    await reassignment.selectOption({ label: 'Offlease Fredericksburg' });
    await expect(laurelRow).not.toBeVisible();

    await page.getByRole('button', { name: /^Offlease Fredericksburg\s+\d+$/ }).click();
    const reassignedRow = page.locator('tr').filter({ hasText: 'Andres Felipe' });
    await expect(reassignedRow).toBeVisible();
    await expect(reassignedRow).toContainText(/(?:Pay in cash|Pagara en cash \/ de contado)/);
    await page.screenshot({ path: 'output/screenshots/day5-easterns-active-dealer-reassigned.png', fullPage: true });

    const copyRequest = page.waitForRequest((request) => request.method() === 'POST' && /\/api\/leads\/[^/]+\/copy$/.test(new URL(request.url()).pathname));
    await reassignedRow.getByLabel('Copiar a…').selectOption({ label: 'Offlease Motors Stafford' });
    const copyDialog = page.getByRole('dialog', { name: 'Copiar lead a otro dealer' });
    await expect(copyDialog).toBeVisible();
    await copyDialog.getByRole('button', { name: 'Sí, copiar lead' }).click();
    const request = await copyRequest;
    expect(request.postDataJSON()).toMatchObject({ sourceDealerId: expect.any(String), targetDealerId: expect.any(String) });

    await page.getByRole('button', { name: /^Offlease Motors Stafford\s+\d+$/ }).click();
    const copiedRow = page.locator('tr').filter({ hasText: 'Andres Felipe' });
    await expect(copiedRow).toBeVisible();
    await expect(copiedRow).toContainText(/(?:Pay in cash|Pagara en cash \/ de contado)/);
    await page.screenshot({ path: 'output/screenshots/day5-easterns-active-dealer-copied.png', fullPage: true });
  });
});
