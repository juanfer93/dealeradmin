import { mkdirSync } from 'node:fs';
import { test, expect } from '@playwright/test';

test('permite abrir la conversación del lead y renderiza WhatsApp y Messenger', async ({ page }) => {
  await page.route('**/api/auth/session', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ authenticated: true }) }));
  await page.route('**/api/leads?*', async (route) => {
    const status = new URL(route.request().url()).searchParams.get('status');
    const lead = {
      id: status === 'sent' ? 'sent-lead' : 'pending-lead', dealerId: 'demo-dealer', dealerName: 'Fredericksburg demo',
      name: status === 'sent' ? 'Alex Sent' : 'Ana Pending', phone: '+15551234567', vehicleType: 'SUV', downPayment: '$2,000',
      identification: null, bankAccount: null, documents: null, purchaseTimeline: 'this week', status, messageText: 'Lead de prueba', createdAt: '2026-11-01T10:00:00Z',
    };
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ dealers: [{ id: 'demo-dealer', code: 'FRED', name: 'Fredericksburg demo', pendingCount: 1 }], leads: [lead], wroteAgainCount: 0 }) });
  });

  await page.route('**/api/leads/*/conversation?*', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ conversations: [
      { id: 'whatsapp-demo', channel: 'whatsapp', status: 'queued', firstMessageAt: '2026-11-01T10:00:00Z', lastMessageAt: '2026-11-01T10:02:00Z', messages: [
        { id: 'wa-in', direction: 'inbound', body: 'Hola, busco una camioneta.', occurredAt: '2026-11-01T10:00:00Z' },
        { id: 'wa-out', direction: 'outbound', body: '¿Qué presupuesto tienes?', occurredAt: '2026-11-01T10:02:00Z' },
      ] },
      { id: 'messenger-demo', channel: 'messenger', status: 'queued', firstMessageAt: '2026-11-01T09:00:00Z', lastMessageAt: '2026-11-01T09:03:00Z', messages: [
        { id: 'ms-in', direction: 'inbound', body: 'Do you have SUVs?', occurredAt: '2026-11-01T09:00:00Z' },
        { id: 'ms-out', direction: 'outbound', body: 'Yes, what is your budget?', occurredAt: '2026-11-01T09:03:00Z' },
      ] },
    ] }) });
  });

  await page.goto('/app');
  const pendingRow = page.locator('tbody tr').filter({ hasText: 'Ana Pending' });
  await expect(pendingRow).toBeVisible();
  await pendingRow.getByRole('button', { name: 'Ver conversación' }).click();
  const modal = page.getByRole('dialog');
  await expect(modal).toContainText('Hola, busco una camioneta.');
  await expect(modal).toContainText('En cola · calificación completa');
  await expect(modal.locator('header')).toContainText('WhatsApp');
  await expect(modal.getByRole('navigation', { name: 'Canales de conversación' }).getByRole('button')).toHaveCount(2);

  mkdirSync('output/screenshots', { recursive: true });
  await page.screenshot({ path: 'output/screenshots/conversation-viewer-whatsapp.png', fullPage: true });
  await modal.getByRole('button', { name: 'Messenger' }).click();
  await expect(modal).toContainText('Do you have SUVs?');
  await expect(modal.locator('header')).toContainText('Messenger');
  await page.screenshot({ path: 'output/screenshots/conversation-viewer-messenger.png', fullPage: true });

  await modal.getByRole('button', { name: 'Cerrar conversación' }).click();
  await page.getByRole('tab', { name: /Sent|Enviados/ }).click();
  const sentRow = page.locator('tbody tr').filter({ hasText: 'Alex Sent' });
  await expect(sentRow).toBeVisible();
  await sentRow.getByRole('button', { name: 'Ver conversación' }).click();
  await expect(page.getByRole('dialog')).toContainText('Hola, busco una camioneta.');
});

test('explica la retención sin perder la ficha ni los mensajes nuevos', async ({ page }) => {
  await page.route('**/api/auth/session',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({authenticated:true})}));
  await page.route('**/api/leads?*',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({dealers:[{id:'retention-dealer',name:'Dealer QA',code:'QA',pendingCount:1}],leads:[{id:'retention-lead',dealerId:'retention-dealer',dealerName:'Dealer QA',name:'Carlos Retencion',phone:'+17035550189',vehicleType:'Toyota Corolla 2021',downPayment:'3000',documents:'Paystubs',purchaseTimeline:'Este mes',status:'pending',messageText:'Ficha normalizada conservada',createdAt:'2026-11-01T10:00:00Z'}],wroteAgainCount:0})}));
  await page.route('**/api/leads/*/conversation?*',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({conversations:[{id:'retained',channel:'whatsapp',status:'sent',firstMessageAt:'2026-11-01T10:00:00Z',lastMessageAt:'2026-12-30T10:00:00Z',historyPrunedBefore:'2026-11-30T00:00:00Z',messages:[{id:'new',direction:'inbound',body:'Hola, sigo interesado.',occurredAt:'2026-12-30T10:00:00Z'}]}]})}));
  await page.goto('/app');
  const row=page.locator('tbody tr').filter({hasText:'Carlos Retencion'});
  await expect(row).toContainText('Toyota Corolla 2021');
  await row.getByRole('button',{name:'Ver conversación'}).click();
  const modal=page.getByRole('dialog');
  await expect(modal.getByRole('status')).toContainText('Se conservan la ficha del contacto y sus documentos.');
  await expect(modal).toContainText('Hola, sigo interesado.');
  await expect(modal).toContainText('Carlos Retencion');
  await expect(modal).not.toContainText('[Mensaje sin texto]');
  await page.screenshot({path:'tmp/conversation-retention-viewer.png',fullPage:true});
});

test('avisa de la limpieza y no repite el modal después de Entendido', async ({ page }) => {
  await page.route('**/api/auth/session',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({authenticated:true})}));
  await page.route('**/api/leads?*',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({dealers:[{id:'retention-dealer',name:'Dealer QA',code:'QA',pendingCount:1}],leads:[{id:'retention-lead',dealerId:'retention-dealer',dealerName:'Dealer QA',name:'Carlos Retencion',phone:'+17035550189',vehicleType:'Toyota Corolla 2021',downPayment:'3000',documents:'Paystubs',purchaseTimeline:'Este mes',status:'pending',messageText:'Ficha normalizada conservada',createdAt:'2026-11-01T10:00:00Z'}],wroteAgainCount:0})}));
  let acknowledged=false;let statusRequests=0;
  const notification={eventKey:'completed:qa-run',status:'completed',occurredAt:'2026-12-25T17:05:00Z',nextRunAt:'2027-01-01T17:00:00Z',summary:{conversations:12,messages:240,logs:50}};
  await page.route('**/api/maintenance/history-retention',route=>{statusRequests++;return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({configured:true,notification:{...notification,unread:!acknowledged}})});});
  await page.route('**/api/maintenance/history-retention/acknowledge',route=>{acknowledged=route.request().postDataJSON().eventKey===notification.eventKey;return route.fulfill({status:acknowledged?200:400,contentType:'application/json',body:JSON.stringify({acknowledged})});});
  await page.goto('/app');
  const modal=page.getByRole('dialog',{name:'Limpieza de historial completada'});
  await expect(modal).toContainText('Tus leads, su calificación y los documentos se conservaron.');
  await expect(modal).toContainText('240');
  await expect(modal).toContainText('Próxima limpieza');
  await page.screenshot({path:'tmp/history-retention-notification.png',fullPage:true});
  await modal.getByRole('button',{name:'Entendido'}).click();
  await expect(modal).not.toBeVisible();
  expect(acknowledged).toBe(true);
  await page.reload();
  await expect.poll(()=>statusRequests).toBeGreaterThanOrEqual(2);
  await expect(page.getByRole('dialog',{name:'Limpieza de historial completada'})).toHaveCount(0);
  await expect(page.locator('tbody tr').filter({hasText:'Carlos Retencion'})).toBeVisible();
  notification.eventKey='completed:qa-run-2';
  notification.summary.messages=500;
  notification.occurredAt='2027-01-01T17:05:00Z';
  notification.nextRunAt='2027-01-08T17:00:00Z';
  acknowledged=false;
  await page.reload();
  await expect(page.getByRole('dialog',{name:'Limpieza de historial completada'})).toContainText('500');
});
