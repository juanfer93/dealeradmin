import { expect,test } from '../../../../e2e/test';

test('keeps contacts in their dealer and removes cross-dealer copy controls',async({page})=>{
  await page.goto('/login');
  await page.fill('input[name="username"]','operator');
  await page.fill('input[name="password"]','test-password');
  await page.getByRole('button',{name:'Ingresar'}).click();
  await expect(page).toHaveURL(/\/app$/);
  await page.getByRole('button',{name:/^Easterns Laurel(?:\s+En pausa)?\s+\d+$/}).click();
  const row=page.locator('tr').filter({hasText:'Andres Felipe'});
  await expect(row).toBeVisible();
  await expect(row).toContainText(/(?:Pay in cash|Pagara en cash \/ de contado)/);
  await expect(page.getByLabel('Copiar a…',{exact:true})).toHaveCount(0);
  await expect(page.getByLabel('Asignar a dealer activo',{exact:true})).toHaveCount(0);
  const copy=await page.request.post('/api/leads/removed-feature/copy',{data:{sourceDealerId:'dealer-laurel',targetDealerId:'dealer-stafford'}});
  expect(copy.status()).toBe(410);
  await page.getByRole('button',{name:/^Offlease Fredericksburg\s+\d+$/}).click();
  await expect(page.locator('tr').filter({hasText:'Andres Felipe'})).toHaveCount(0);
  await page.screenshot({path:'output/screenshots/dealer-identity-no-copy.png',fullPage:true});
  await page.setViewportSize({width:390,height:844});
  await expect(page.getByLabel('Copiar a…',{exact:true})).toHaveCount(0);
});
