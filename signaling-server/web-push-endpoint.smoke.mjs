// Smoke 2944d #6 — Host-Liste der Web-Push-Endpoints (isAllowedPushEndpoint).
// Der Endpoint kommt vom Client (/push/register); nur echte Push-Dienste dürfen
// Ziel eines Server-Requests werden (SSRF, Audit-2912 #3). Reine Funktion, kein
// Server-Start. Lauf: node signaling-server/web-push-endpoint.smoke.mjs

delete process.env.NODE_ENV; // Loopback-Ausnahme gilt nur unter NODE_ENV=test
const { isAllowedPushEndpoint } = await import('./web-push.js');

const cases = [
  ['https://fcm.googleapis.com/fcm/send/abc', true],
  ['https://updates.push.services.mozilla.com/wpush/v2/abc', true],
  ['https://wns2-par02p.notify.windows.com/w/?token=abc', true],
  ['https://web.push.apple.com/QAbc', true],
  ['https://api.push.apple.com/3/device/abc', true],
  ['http://fcm.googleapis.com/fcm/send/abc', false],          // kein https
  ['https://fcm.googleapis.com:8443/fcm/send/abc', false],    // fremder Port
  ['https://user:pw@fcm.googleapis.com/x', false],            // Zugangsdaten
  ['https://fcm.googleapis.com.evil.example/x', false],       // Präfix-Trick
  ['https://evilpush.services.mozilla.com/x', false],         // Suffix ohne Punkt
  ['https://push.services.mozilla.com/x', false],             // nackter Suffix
  ['https://169.254.169.254/latest/meta-data', false],
  ['http://127.0.0.1:8080/push', false],
  ['https://localhost/push', false],
  ['not a url', false],
  [42, false],
  [`https://fcm.googleapis.com/${'a'.repeat(2100)}`, false],
];

let failed = 0;
for (const [endpoint, want] of cases) {
  const got = isAllowedPushEndpoint(endpoint);
  const label = typeof endpoint === 'string' ? endpoint.slice(0, 70) : String(endpoint);
  if (got !== want) { failed++; console.error(`  ✗ ${label}: expected ${want}, got ${got}`); }
  else console.log(`  ok: ${label} → ${got}`);
}

process.env.NODE_ENV = 'test';
if (isAllowedPushEndpoint('http://127.0.0.1:8080/push') !== true) {
  failed++; console.error('  ✗ NODE_ENV=test: loopback mock should be allowed');
} else console.log('  ok: NODE_ENV=test allows the loopback mock');

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log('\nALL PASS');
