// Aufgabe 154f — Smoke-Test für die Verwalter→Kind-Einstellungs-E2E-Krypto.
//
// Geprüft wird das ECHTE `src/app/lib/guardian-settings-crypto.ts`
// (`encryptGuardianSettingPayload` / `decryptGuardianSettingPayload`, PWCv1 über
// `cross-owner-crypto.ts`).
//
// Hintergrund: Die Einstellungen, die ein Verwalter ans Kind-Gerät schickt
// (sichtbare Räume, Sprache, Start-Bildschirm, Benachrichtigungen,
// Sichtbarkeit), laufen über das Server-Feld `payload_encrypted`. Bis 154f war
// das Feld trotz Namen Klartext — der Server konnte mitlesen, welche Raum-IDs
// ein Verwalter freigibt. Jetzt echt Ende-zu-Ende.
//
//   1) Das Kind hat eine ECDSA-P-256-Identität (wie `createIdentity`).
//      Der Verwalter verschlüsselt mit dem Public-Key des Kindes, das Kind
//      entschlüsselt mit seinem eigenen Private-Key (Re-Import ECDSA→ECDH,
//      gleiche Kurve — der Trick aus Aufgabe 1226b/283).
//   2) Round-Trip für alle Payload-Formen (bare String, JSON-Array, JSON-Objekt)
//      ist byte-identisch.
//   3) Der Ciphertext enthält keinen Klartext (Server sieht nur Daten-Brei).
//   4) Ein fremder Schlüssel kann NICHT entschlüsseln.
//   5) Übergang: ältere Klartext-Payloads (vor 154f) werden am fehlenden
//      PWCv1-Magic erkannt und unverändert durchgereicht.
//
// 1257h: Bis hierher baute dieser Test PWCv1 im Testfile NACH („direkt auf
// WebCrypto, ohne App-Module/Alias") und prüfte damit nur seine eigene Kopie —
// keine Änderung am Modul konnte ihn rot machen. Ein Test, der beim
// Kaputtmachen des Geprüften grün bleibt, belegt nichts (S7). `npx tsx` lädt
// das Modul samt `@/`-Alias direkt; nachgebaut bleibt nur die Umgebung
// (localStorage/window), Vorbild ist `tests/guardian-relay-crypto.smoke.mjs`.
//
// Gegenproben am ECHTEN Modul gefahren: siehe Gate-Eintrag.
//
// Lauf:  npx tsx tests/guardian-settings-crypto.smoke.mjs

// ── Umgebung: cross-owner-crypto zieht Browser-Globals beim Laden ───────────
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: 'https:', host: 'localhost', hostname: 'localhost', href: 'https://localhost/', origin: 'https://localhost' };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', language: 'de', onLine: true }, configurable: true }); } catch { /* schon gesetzt */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

const subtle = globalThis.crypto.subtle;
const MAGIC = new Uint8Array([0x50, 0x57, 0x76, 0x31]); // "PWv1"
const IV_BYTES = 12;
const EPK = 65; // P-256 uncompressed: 0x04 | X(32) | Y(32)
const HEADER = 4 + EPK + IV_BYTES;
const HKDF_INFO = 'aregoland/cross-owner/pwcv1';

let failed = false;
const ok = (cond, label) => {
  console.log(`${cond ? 'OK  ' : 'FAIL'} ${label}`);
  if (!cond) failed = true;
};

const { encryptGuardianSettingPayload, decryptGuardianSettingPayload } = await import(
  "../src/app/lib/guardian-settings-crypto.ts"
);

// Nur Umgebung: base64 <-> Bytes fuer die Klartext-Pruefung am Ciphertext.
function unb64(s) { const bin = atob(s); const a = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i); return a; }

// ── Test ────────────────────────────────────────────────────────────────────
const kp = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const pub = await subtle.exportKey('jwk', kp.publicKey);   // trägt key_ops/alg — wird beim Re-Import gestrippt
const priv = await subtle.exportKey('jwk', kp.privateKey);
const childId = 'AC-AB-12345678';

const payloads = [
  'de',
  'dashboard',
  JSON.stringify(['AC-X-1', 'AC-Y-2']),
  JSON.stringify({ push: true, messages: false, calls: true, sounds: true }),
  JSON.stringify({ hideOnline: true }),
];
for (const payload of payloads) {
  const ct = await encryptGuardianSettingPayload(childId, pub, payload);
  ok(!ct.includes('push') && !ct.includes('AC-X') && !ct.includes('hideOnline') && ct !== payload,
    `Ciphertext leakt keinen Klartext (${payload.slice(0, 24)})`);
  const round = await decryptGuardianSettingPayload(priv, childId, ct);
  ok(round === payload, `Round-Trip identisch (${payload.slice(0, 24)})`);
}

// Der Ciphertext traegt wirklich das PWCv1-Magic — sonst wuerde ihn die
// Legacy-Erkennung unten als Alt-Klartext durchreichen und der Round-Trip waere
// auch dann gruen, wenn gar nicht verschluesselt wurde.
{
  const ct = await encryptGuardianSettingPayload(childId, pub, 'de');
  const bytes = unb64(ct);
  ok(bytes[0] === 0x50 && bytes[1] === 0x57 && bytes[2] === 0x76 && bytes[3] === 0x31,
    'Ciphertext beginnt mit dem PWCv1-Magic (ist also echt verschlüsselt)');
}

// Fremder Schlüssel kann nicht entschlüsseln
const kp2 = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const priv2 = await subtle.exportKey('jwk', kp2.privateKey);
{
  const ct = await encryptGuardianSettingPayload(childId, pub, 'geheim');
  let rejected = false;
  let out = null;
  try { out = await decryptGuardianSettingPayload(priv2, childId, ct); } catch { rejected = true; }
  ok(rejected || out !== 'geheim', 'Fremder Schlüssel wird abgewiesen');
}

// Die Geraete-ID des Empfaengers haengt in der Schluessel-Ableitung (HKDF-info)
// mit drin — richtiger Schluessel, falsche ID geht NICHT auf. Ohne diesen Fall
// bliebe die Bindung ungeprueft: die Gegenprobe (info ohne Empfaenger-ID) liess
// den Test gruen, weil Ver- und Entschluesseln dieselbe falsche Ableitung
// benutzen und der Fremd-Schluessel-Fall schon an ECDH scheitert.
{
  const ct = await encryptGuardianSettingPayload(childId, pub, 'geheim');
  let rejected = false;
  let out = null;
  try { out = await decryptGuardianSettingPayload(priv, 'AC-ZZ-87654321', ct); } catch { rejected = true; }
  ok(rejected || out !== 'geheim', 'falsche Empfänger-ID entschlüsselt nicht (HKDF-Bindung)');
}

// Legacy-Klartext-Payloads werden unverändert durchgereicht
for (const legacy of ['de', '["AC-X-1"]', 'dashboard', '{"push":true}']) {
  const out = await decryptGuardianSettingPayload(priv, childId, legacy);
  ok(out === legacy, `Legacy-Klartext durchgereicht (${legacy.slice(0, 24)})`);
}

console.log(failed ? '\nSMOKE FAILED' : '\nSMOKE PASSED');
process.exit(failed ? 1 : 0);
