import { chromium } from '@playwright/test';

const DEV_URL = 'https://dev.aregoland.eu/';
const HTTP_CREDS = { username: 'dev', password: 'aregoland2026' };

const ID_A = {
  deviceId: 'e8c281e46b12ae181da0e191',
  displayName: 'Tester Alice',
  publicKeyJwk: {"key_ops":["verify"],"ext":true,"kty":"EC","x":"3jimg1uWqu1nmLexOQwp-FltUOLHpq5hzOvfACBaSE8","y":"fETocWSBxDDFheafrFw9Xw1X2Yl58-wu2mXXFvGK0v8","crv":"P-256"},
  privateKeyJwk: {"key_ops":["sign"],"ext":true,"kty":"EC","x":"3jimg1uWqu1nmLexOQwp-FltUOLHpq5hzOvfACBaSE8","y":"fETocWSBxDDFheafrFw9Xw1X2Yl58-wu2mXXFvGK0v8","crv":"P-256","d":"QkL-NuYW7IKqINxaWY8yfHr-FqJ5e9Ynlofud1D1o5k"},
  createdAt: '2026-01-01T00:00:00.000Z',
};
const ID_B = {
  deviceId: '6eab0f15c88315faf66fcaf8',
  displayName: 'Tester Bob',
  publicKeyJwk: {"key_ops":["verify"],"ext":true,"kty":"EC","x":"GPBOYzEQjm6ZoVmeV0Ti9Ej4jP_5Zh4m_rs8AFkfOp8","y":"wBQNHq_UVdGeQQIFJrGALiqrnzqsTy4GFuS3Ux0AGT8","crv":"P-256"},
  privateKeyJwk: {"key_ops":["sign"],"ext":true,"kty":"EC","x":"GPBOYzEQjm6ZoVmeV0Ti9Ej4jP_5Zh4m_rs8AFkfOp8","y":"wBQNHq_UVdGeQQIFJrGALiqrnzqsTy4GFuS3Ux0AGT8","crv":"P-256","d":"cYwiIv9xm50FxSAuqXQdfPWlK06BEtk2kSBsQMgOvBo"},
  createdAt: '2026-01-01T00:00:00.000Z',
};
const ROOM_ID = [ID_A.deviceId, ID_B.deviceId].sort().join(':');

// Debug: App mit neuen Schlüsseln + FSK laden
(async () => {
  const browser = await chromium.launch({ headless: true, args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--ignore-certificate-errors'] });
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true, httpCredentials: HTTP_CREDS, permissions: ['camera', 'microphone'], serviceWorkers: 'block' });

  await ctx.addInitScript((s: any) => {
    localStorage.setItem('aregoland_identity', JSON.stringify(s.identity));
    localStorage.setItem('aregoland_contacts', JSON.stringify(s.contacts));
    localStorage.setItem('aregoland_contact_statuses', JSON.stringify(s.contactStatuses));
    localStorage.setItem('aregoland_chats', JSON.stringify(s.chats));
    localStorage.setItem('aregoland_fsk', JSON.stringify(s.fsk));
  }, {
    identity: { deviceId: ID_A.deviceId, displayName: ID_A.displayName, publicKeyJwk: ID_A.publicKeyJwk, privateKeyJwk: ID_A.privateKeyJwk, createdAt: ID_A.createdAt, keyType: 'jwk', keyMaterial: 'software', is_child: false },
    contacts: [{ deviceId: ID_B.deviceId, displayName: ID_B.displayName, publicKeyJwk: ID_B.publicKeyJwk, addedAt: '2026-01-01T00:00:00.000Z' }],
    contactStatuses: { [ID_B.deviceId]: 'mutual' },
    chats: [{ id: ID_B.deviceId, name: ID_B.displayName, avatarUrl: '', isGroup: false, lastMessage: 'Test', time: '10:00', sortKey: 1700000000000, unreadCount: 0, roomId: ROOM_ID }],
    fsk: { level: 18, verified: true, verifiedAt: '2026-01-01T00:00:00.000Z', method: 'eudi', eudiHash: 'test-eudi-440ai' },
  });

  const page = await ctx.newPage();
  const logs: string[] = [];
  const errors: string[] = [];
  page.on('console', m => {
    if (m.type() === 'error') errors.push(m.text());
    if (m.type() === 'log' && m.text().includes('[P2P]')) logs.push(m.text());
  });

  await page.goto(DEV_URL);
  await page.waitForTimeout(5000);

  const body = await page.evaluate(() => document.body.innerText.substring(0, 600));
  const ls = await page.evaluate(() => ({
    identity: !!localStorage.getItem('aregoland_identity'),
    fsk: localStorage.getItem('aregoland_fsk') ? JSON.parse(localStorage.getItem('aregoland_fsk')!) : null,
    showOnboarding: document.querySelector('.fixed.inset-0.z-50') !== null,
    url: window.location.href,
  }));

  console.log('Body:', body);
  console.log('LS:', JSON.stringify(ls));
  console.log('P2P logs:', logs.slice(0, 5).join('\n'));
  console.log('Errors:', errors.slice(0, 5).join('\n'));

  await page.screenshot({ path: '/tmp/debug-440ai-v3.png' });
  await browser.close();
})();
