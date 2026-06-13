import { test } from '@playwright/test';

const DEV_URL = 'https://dev.aregoland.eu/';
const HTTP_CREDS = { username: 'dev', password: 'aregoland2026' };
const ID_A = 'AC-TEST-440AI-A';
const ID_B = 'AC-TEST-440AI-B';
const ROOM_ID = [ID_A, ID_B].sort().join(':');

test('debug: Menschen-Tab navigieren', async ({ browser }) => {
  const storage = {
    identity: { deviceId: ID_A, displayName: 'Tester Alice', publicKeyJwk: { kty: 'EC', crv: 'P-256', x: 'AAAA', y: 'BBBB' }, privateKeyJwk: { kty: 'EC', crv: 'P-256', x: 'AAAA', y: 'BBBB', d: 'CCCC' }, createdAt: '2026-01-01T00:00:00.000Z' },
    contacts: [{ deviceId: ID_B, displayName: 'Tester Bob', publicKeyJwk: { kty: 'EC', crv: 'P-256', x: 'AAAA', y: 'BBBB' }, addedAt: '2026-01-01T00:00:00.000Z' }],
    contactStatuses: { [ID_B]: 'mutual' },
    chats: [{ id: ID_B, name: 'Tester Bob', avatarUrl: '', isGroup: false, lastMessage: 'Hallo', time: '10:00', sortKey: 1700000000000, unreadCount: 0, roomId: ROOM_ID }],
  };

  const ctx = await browser.newContext({ ignoreHTTPSErrors: true, httpCredentials: HTTP_CREDS, permissions: ['camera', 'microphone'] });
  await ctx.addInitScript((s) => {
    localStorage.setItem('aregoland_identity', JSON.stringify(s.identity));
    localStorage.setItem('aregoland_contacts', JSON.stringify(s.contacts));
    localStorage.setItem('aregoland_contact_statuses', JSON.stringify(s.contactStatuses));
    localStorage.setItem('aregoland_chats', JSON.stringify(s.chats));
  }, storage);

  const page = await ctx.newPage();
  await page.goto(DEV_URL);
  await page.waitForTimeout(4000);

  // Klick auf "Menschen"-Tab
  const peopleTab = page.getByText('Menschen', { exact: true });
  if (await peopleTab.isVisible()) {
    await peopleTab.click();
    console.log('Menschen-Tab geklickt');
  } else {
    console.log('Menschen-Tab nicht sichtbar');
  }
  await page.waitForTimeout(2000);

  const bodyText = await page.evaluate(() => document.body.innerText.substring(0, 800));
  console.log('Nach Menschen-Tab:', bodyText);

  // Screenshot
  await page.screenshot({ path: '/tmp/debug-440ai-menschen.png' });
  await ctx.close();
});
