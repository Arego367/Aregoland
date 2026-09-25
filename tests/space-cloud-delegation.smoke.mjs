// Aufgabe 418v — Smoke-Test für den Delegations-Nachweis (Capability-Grant) der
// Haus-Wolke-Verwalter-Aktionen.
//
// Der Gründer stellt einen signierten, selbst-tragenden Grant aus („Gerät G darf
// in Haus S verwalten, gültig bis T"). Geprüft wird das ECHTE
// `src/app/lib/space-cloud-delegation.ts`: `grantCanonical` (der Sign-String),
// `createDelegationGrant` (Ausstellen) und `isGrantUsable` (die Vorprüfung, die
// aus mehreren gecachten Grants den passenden auswählt).
//
// 1257g: Bis hierher baute dieser Test die Primitive im Testfile NACH — er
// prüfte damit nur seine eigene Kopie. Den Ablauf-Riegel (`now >= expires_at`)
// und die Haus-Bindung (`space_id`) aus dem echten `isGrantUsable` zu entfernen
// liess ihn vollständig grün. Ein Test, der beim Kaputtmachen des Geprüften grün
// bleibt, belegt nichts (S7). Die Begründung („kein Bundler / kein `@/`-Alias")
// trägt nicht: `npx tsx` löst beides auf.
//
// ═══ ECHTHEIT — Deckblatt 1320 ══════════════════════════════════════════════
// Der alte Nachbau spiegelte ein Server-`verifyDelegationGrant`, das mit 418x
// ausgebaut war — die Grant-Signatur prüfte danach niemand mehr. Seit 1320b
// prüft das ECHTE Modul (`verifyDelegationGrant`, auf dem Empfänger-Gerät gegen
// den lokal bekannten Gründer). Die drei Fälle, die eine Signatur brauchen,
// laufen darum wieder — gegen den echten Import, nicht gegen eine Kopie:
//   • 11 Roundtrip: ausgestellter Grant wird als echt erkannt
//   • 12 gefälschte Founder-ID (Schlüssel hasht nicht zur behaupteten ID) und
//        der selbst ausgestellte Grant (richtig signiert, aber nicht vom Gründer)
//   • 13 verfälschter Canonical (expires_at nach dem Signieren verlängert)
// Gegenprobe (1320c), je ein Glied im ECHTEN Modul entschärft:
//   ganz `return true` → 11b, 12, 13 rot · Gründer-Abgleich raus → 12 (selbst
//   ausgestellt) rot · `isKeySelfCertifying` raus → 12 (Founder-ID) rot ·
//   Signaturprüfung raus → 13 rot.
// ════════════════════════════════════════════════════════════════════════════
//
// Gegenproben am ECHTEN Modul gefahren: siehe Gate-Eintrag.
//
// Lauf:  npx tsx tests/space-cloud-delegation.smoke.mjs

// ── Umgebung ────────────────────────────────────────────────────────────────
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

let failed = false;
const expect = (label, actual, expected) => {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    console.error(`X ${label}\n  erwartet: ${JSON.stringify(expected)}\n  bekommen: ${JSON.stringify(actual)}`);
    failed = true;
  } else {
    console.log(`OK ${label}`);
  }
};

const CAP_MANAGE = 'manage';
const DAY_MS = 86_400_000;
const SPACE = 'space-abc';
const T0 = 1_700_000_000_000;

const { grantCanonical, createDelegationGrant, isGrantUsable, verifyDelegationGrant } = await import(
  '../src/app/lib/space-cloud-delegation.ts'
);

// Umgebung: ein Test-Gerät mit ECDSA-P-256-Identität (wie `createIdentity`).
async function generateIdentity() {
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const publicKeyJwk = await crypto.subtle.exportKey('jwk', kp.publicKey);
  const privateKeyJwk = await crypto.subtle.exportKey('jwk', kp.privateKey);
  const raw = await crypto.subtle.exportKey('raw', kp.publicKey);
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', raw));
  const deviceId = Array.from(hash.slice(0, 12)).map((b) => b.toString(16).padStart(2, '0')).join('');
  return { deviceId, publicKeyJwk, privateKeyJwk };
}

// ── 1) grantCanonical: stabiles Format ──────────────────────────────────────
expect('grantCanonical Format', grantCanonical({
  space_id: 'S', grantee_device_id: 'G', capabilities: ['manage'], issued_at: 1, expires_at: 2,
}), 'space-cloud-delegation|S|G|manage|1|2');

// ── 2) grantCanonical: Capabilities sortiert (Reihenfolge egal) ─────────────
// Ohne die Sortierung ergäbe dieselbe Erlaubnis zwei verschiedene Sign-Strings —
// ein Grant, den der Aussteller anders herum aufschrieb, wäre nicht wiederzuerkennen.
expect('grantCanonical sortiert Capabilities reihenfolge-unabhängig',
  grantCanonical({ space_id: 'S', grantee_device_id: 'G', capabilities: ['b', 'a'], issued_at: 1, expires_at: 2 }),
  grantCanonical({ space_id: 'S', grantee_device_id: 'G', capabilities: ['a', 'b'], issued_at: 1, expires_at: 2 }));

// Jedes Feld des Canonical muss ihn auch wirklich verändern — sonst deckte eine
// Signatur darüber das Feld nicht ab.
{
  const base = { space_id: 'S', grantee_device_id: 'G', capabilities: ['manage'], issued_at: 1, expires_at: 2 };
  const c = grantCanonical(base);
  for (const [feld, abweichung] of [
    ['space_id', { space_id: 'S2' }],
    ['grantee_device_id', { grantee_device_id: 'G2' }],
    ['capabilities', { capabilities: ['manage', 'x'] }],
    ['issued_at', { issued_at: 99 }],
    ['expires_at', { expires_at: 99 }],
  ]) {
    expect(`grantCanonical deckt ${feld} ab`, grantCanonical({ ...base, ...abweichung }) !== c, true);
  }
}

const founder = await generateIdentity();
const member = await generateIdentity();

const grant = await createDelegationGrant({
  spaceId: SPACE,
  granteeDeviceId: member.deviceId,
  capabilities: [CAP_MANAGE],
  signingKey: { keyType: 'jwk', privateKeyJwk: founder.privateKeyJwk },
  founderDeviceId: founder.deviceId,
  founderPublicKeyJwk: founder.publicKeyJwk,
  now: T0,
});

// ── 3) Ausstellen: Felder stehen wie bestellt ───────────────────────────────
expect('createDelegationGrant setzt v/space/grantee/caps',
  [grant.v, grant.space_id, grant.grantee_device_id, grant.capabilities],
  [1, SPACE, member.deviceId, [CAP_MANAGE]]);
expect('createDelegationGrant setzt Standard-Laufzeit 30 Tage',
  grant.expires_at - grant.issued_at, 30 * DAY_MS);
expect('createDelegationGrant legt den Gründer-Schlüssel inline bei',
  [grant.founder_id, typeof grant.founder_public_key_jwk, typeof grant.signature],
  [founder.deviceId, 'object', 'string']);

// ── 4) isGrantUsable: der frische Grant passt ───────────────────────────────
expect('frischer Grant ist brauchbar',
  isGrantUsable(grant, SPACE, member.deviceId, CAP_MANAGE, T0 + DAY_MS), true);

// ── 5) abgelaufen → nicht brauchbar ─────────────────────────────────────────
expect('abgelaufener Grant → nicht brauchbar',
  isGrantUsable(grant, SPACE, member.deviceId, CAP_MANAGE, T0 + 31 * DAY_MS), false);
// Genau am Ablauf-Zeitpunkt ist er schon weg (>=, nicht >).
expect('exakt am expires_at → nicht mehr brauchbar',
  isGrantUsable(grant, SPACE, member.deviceId, CAP_MANAGE, grant.expires_at), false);

// ── 6) falsches Haus → nicht brauchbar ──────────────────────────────────────
expect('falsches Haus → nicht brauchbar',
  isGrantUsable(grant, 'space-other', member.deviceId, CAP_MANAGE, T0 + DAY_MS), false);

// ── 7) falsches Gerät (grantee != Aktor) → nicht brauchbar ──────────────────
expect('falsches Gerät → nicht brauchbar',
  isGrantUsable(grant, SPACE, founder.deviceId, CAP_MANAGE, T0 + DAY_MS), false);

// ── 8) fehlende Capability → nicht brauchbar ────────────────────────────────
expect('fehlende Capability → nicht brauchbar',
  isGrantUsable(grant, SPACE, member.deviceId, 'admin-super', T0 + DAY_MS), false);

// ── 9) Uhr steht VOR dem Ausstellen → nicht brauchbar (Toleranz 1 Minute) ───
// Ein Grant aus der Zukunft darf nicht schon gelten; die Minute Spielraum fängt
// nur die Uhren-Differenz zwischen zwei Geräten ab.
expect('Grant aus der Zukunft (jenseits der Toleranz) → nicht brauchbar',
  isGrantUsable(grant, SPACE, member.deviceId, CAP_MANAGE, T0 - 5 * 60_000), false);
expect('Grant innerhalb der Uhr-Toleranz → brauchbar',
  isGrantUsable(grant, SPACE, member.deviceId, CAP_MANAGE, T0 - 30_000), true);

// ── 10) Kaputte Eingaben → nicht brauchbar (fail-closed) ────────────────────
expect('null-Grant → nicht brauchbar', isGrantUsable(null, SPACE, member.deviceId, CAP_MANAGE, T0), false);
expect('fremde Version → nicht brauchbar',
  isGrantUsable({ ...grant, v: 2 }, SPACE, member.deviceId, CAP_MANAGE, T0 + DAY_MS), false);
expect('Zeitfelder keine Zahlen → nicht brauchbar',
  isGrantUsable({ ...grant, expires_at: 'später' }, SPACE, member.deviceId, CAP_MANAGE, T0 + DAY_MS), false);
expect('capabilities keine Liste → nicht brauchbar',
  isGrantUsable({ ...grant, capabilities: 'manage' }, SPACE, member.deviceId, CAP_MANAGE, T0 + DAY_MS), false);

// ── 11) Echtheit: Roundtrip ─────────────────────────────────────────────────
expect('ausgestellter Grant ist echt (gegen den Gründer)',
  await verifyDelegationGrant(grant, founder.deviceId), true);
expect('ohne bekannten Gründer → nicht echt (fail-closed)',
  await verifyDelegationGrant(grant, undefined), false);

// ── 12) Echtheit: gefälschte Founder-ID / selbst ausgestellt ────────────────
// Der Grant behauptet den echten Gründer, trägt aber den Schlüssel des
// Mitglieds und dessen Signatur — der Schlüssel hasht nicht zur Gründer-ID.
const forgedKey = await createDelegationGrant({
  spaceId: SPACE, granteeDeviceId: member.deviceId, capabilities: [CAP_MANAGE],
  signingKey: { keyType: 'jwk', privateKeyJwk: member.privateKeyJwk },
  founderDeviceId: founder.deviceId, founderPublicKeyJwk: member.publicKeyJwk, now: T0,
});
expect('gefälschte Founder-ID (Schlüssel hasht nicht zur ID) → nicht echt',
  await verifyDelegationGrant(forgedKey, founder.deviceId), false);
// Stimmig in sich, aber vom Mitglied selbst ausgestellt (S17).
const selfIssued = await createDelegationGrant({
  spaceId: SPACE, granteeDeviceId: member.deviceId, capabilities: [CAP_MANAGE],
  signingKey: { keyType: 'jwk', privateKeyJwk: member.privateKeyJwk },
  founderDeviceId: member.deviceId, founderPublicKeyJwk: member.publicKeyJwk, now: T0,
});
expect('selbst ausgestellter Grant → nicht echt',
  await verifyDelegationGrant(selfIssued, founder.deviceId), false);

// ── 13) Echtheit: verfälschter Canonical ────────────────────────────────────
expect('expires_at nach dem Signieren verlängert → nicht echt',
  await verifyDelegationGrant({ ...grant, expires_at: grant.expires_at + 365 * DAY_MS }, founder.deviceId), false);
expect('Capability nach dem Signieren ergänzt → nicht echt',
  await verifyDelegationGrant({ ...grant, capabilities: [CAP_MANAGE, 'admin-super'] }, founder.deviceId), false);

if (failed) { console.error('\nFEHLGESCHLAGEN'); process.exit(1); }
console.log('\nAlle Delegation-Checks bestanden.');
