// Welcher Satz unter „AL-ID wechseln" steht, hängt am GRUND der Absage, nicht
// am Status allein (2941h).
//
// DER BEFUND. `changeAlIdOnServer` machte aus JEDEM 403 „no_al_id" — und die
// Oberfläche sagte dann „Für dieses Gerät gibt es keine AL-ID zum Wechseln".
// Der Server antwortet 403 aber auch für `fsk_zu_niedrig` (veralteter
// Stufen-Spiegel), `invalid_signature` und die Schlüssel-Anker-Fehler. Die
// AL-ID gibt es in all diesen Fällen; der Satz war schlicht falsch.
//
// Geprüft:
//   1. 404 (`no_al_id`) → no_al_id.
//   2. 403 `storage_device_has_no_al_id` → no_al_id.
//   3. 403 `fsk_zu_niedrig`, 403 `invalid_signature`, 400 `timestamp_expired`
//      → failed (der allgemeine Satz), nie no_al_id.
//   4. 429 → too_soon mit Zeitpunkt; 200 → ok mit der neuen AL-ID.
//
// Lauf: npx tsx tests/al-id-change-reason.smoke.mjs

const speicher = new Map();
globalThis.localStorage = {
  getItem: (k) => (speicher.has(k) ? speicher.get(k) : null),
  setItem: (k, v) => { speicher.set(k, String(v)); },
  removeItem: (k) => { speicher.delete(k); },
  clear: () => speicher.clear(),
};
globalThis.window ??= { dispatchEvent: () => true, addEventListener: () => {}, removeEventListener: () => {} };
globalThis.CustomEvent ??= class extends Event { constructor(t, o) { super(t); this.detail = o?.detail; } };

const { changeAlIdOnServer } = await import('../src/app/auth/identity.ts');

let rot = 0;
function halt(name, ok, sagt) {
  if (ok) { console.log(`  ok   ${name}`); return; }
  rot++;
  console.error(`  FEHLT ${name}: ${sagt}`);
}

const paar = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const identity = {
  deviceId: 'AC-TE-ST-29-41',
  keyType: 'jwk',
  privateKeyJwk: await crypto.subtle.exportKey('jwk', paar.privateKey),
  publicKeyJwk: await crypto.subtle.exportKey('jwk', paar.publicKey),
};

function antworte(status, body) {
  globalThis.fetch = async () => ({
    status,
    ok: status >= 200 && status < 300,
    json: async () => body,
  });
}

async function grund(status, body) {
  antworte(status, body);
  return changeAlIdOnServer(identity);
}

let r = await grund(404, { error: 'no_al_id' });
halt('1 404 heißt keine AL-ID', r.ok === false && r.reason === 'no_al_id', JSON.stringify(r));

r = await grund(403, { error: 'storage_device_has_no_al_id' });
halt('2 Speicher-Gerät heißt keine AL-ID', r.ok === false && r.reason === 'no_al_id', JSON.stringify(r));

for (const [status, body] of [
  [403, { error: 'fsk_zu_niedrig', feature: 'account:al-id-change', required: 12 }],
  [403, { error: 'invalid_signature' }],
  [400, { error: 'timestamp_expired' }],
]) {
  r = await grund(status, body);
  halt(`3 ${status} ${body.error} ist der allgemeine Satz, nicht „keine AL-ID"`,
    r.ok === false && r.reason === 'failed', JSON.stringify(r));
}

r = await grund(429, { error: 'change_too_soon', next_change_at: '2026-10-06T10:00:00.000Z' });
halt('4 429 ist die Sperrfrist mit Zeitpunkt', r.ok === false && r.reason === 'too_soon' && r.nextAt instanceof Date, JSON.stringify(r));

r = await grund(200, { ok: true, al_id: 'AL-NEU29' });
halt('4 200 bringt die neue AL-ID', r.ok === true && r.alId === 'AL-NEU29', JSON.stringify(r));

if (rot) {
  console.error(`\n✗ al-id-change-reason: ${rot} rot`);
  process.exit(1);
}
console.log('\n✓ al-id-change-reason: der Satz passt zum Grund.');
