import { chromium } from '@playwright/test';

const DEV_URL = 'https://dev.aregoland.eu/';
const HTTP_CREDS = { username: 'dev', password: 'aregoland2026' };
const ID_A_DEVICE_ID = 'e8c281e46b12ae181da0e191';
const ID_B_DEVICE_ID = '6eab0f15c88315faf66fcaf8';
const ROOM_ID = [ID_A_DEVICE_ID, ID_B_DEVICE_ID].sort().join(':');

(async () => {
  const browser = await chromium.launch({ headless: true, args: ['--ignore-certificate-errors'] });
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true, httpCredentials: HTTP_CREDS, serviceWorkers: 'block' });

  // Spy ZUERST registrieren
  await ctx.addInitScript(() => {
    const orig = (localStorage.setItem as any).bind(localStorage);
    localStorage.setItem = function(key: string, value: string) {
      if (key === 'aregoland_fsk') {
        console.log('[FSK-TRACE] setItem(aregoland_fsk)=' + value.substring(0, 100));
        try {
          throw new Error('stack');
        } catch(e: any) {
          const lines = (e.stack || '').split('\n').slice(1, 7);
          console.log('[FSK-STACK] ' + lines.join(' >> '));
        }
      }
      return orig(key, value);
    };
  });

  // Dann Daten setzen
  await ctx.addInitScript((s: any) => {
    localStorage.setItem('aregoland_identity', JSON.stringify(s.identity));
    localStorage.setItem('aregoland_fsk', JSON.stringify(s.fsk));
    localStorage.setItem('aregoland_contacts', JSON.stringify(s.contacts));
    localStorage.setItem('aregoland_chats', JSON.stringify(s.chats));
    localStorage.setItem('aregoland_contact_statuses', JSON.stringify(s.contactStatuses));
  }, {
    identity: {
      deviceId: ID_A_DEVICE_ID,
      displayName: 'Tester Alice',
      publicKeyJwk: {"key_ops":["verify"],"ext":true,"kty":"EC","x":"3jimg1uWqu1nmLexOQwp-FltUOLHpq5hzOvfACBaSE8","y":"fETocWSBxDDFheafrFw9Xw1X2Yl58-wu2mXXFvGK0v8","crv":"P-256"},
      privateKeyJwk: {"key_ops":["sign"],"ext":true,"kty":"EC","x":"3jimg1uWqu1nmLexOQwp-FltUOLHpq5hzOvfACBaSE8","y":"fETocWSBxDDFheafrFw9Xw1X2Yl58-wu2mXXFvGK0v8","crv":"P-256","d":"QkL-NuYW7IKqINxaWY8yfHr-FqJ5e9Ynlofud1D1o5k"},
      createdAt: '2026-01-01T00:00:00.000Z',
      keyType: 'jwk',
      keyMaterial: 'software',
      is_child: false,
    },
    fsk: { level: 18, verified: true, verifiedAt: '2026-01-01T00:00:00.000Z', method: 'eudi', eudiHash: 'test-eudi-440ai' },
    contacts: [{ deviceId: ID_B_DEVICE_ID, displayName: 'Tester Bob', publicKeyJwk: {}, addedAt: '2026-01-01T00:00:00.000Z' }],
    contactStatuses: { [ID_B_DEVICE_ID]: 'mutual' },
    chats: [{ id: ID_B_DEVICE_ID, name: 'Tester Bob', isGroup: false, roomId: ROOM_ID, sortKey: 1700000000000, unreadCount: 0 }],
  });

  const page = await ctx.newPage();
  const logs: string[] = [];
  page.on('console', m => {
    const t = m.text();
    if (t.includes('FSK-TRACE') || t.includes('FSK-STACK')) logs.push(t);
  });

  await page.goto(DEV_URL);
  await page.waitForTimeout(6000);

  const result = await page.evaluate(() => ({
    fsk: JSON.parse(localStorage.getItem('aregoland_fsk') || 'null'),
    identity: !!localStorage.getItem('aregoland_identity'),
    onboarding: !!document.querySelector('.fixed.inset-0.z-50'),
  }));

  console.log('RESULT:', JSON.stringify(result));
  console.log('LOGS:');
  logs.forEach(l => console.log(l));
  await browser.close();
})();
