// Aufgabe 418w — Smoke-Test für die Delegations-Nachweis-Verteilung über die
// Haus-Sync (Delegation Teil 2 / Schritt 2 von 4).
//
// Geprüft wird das ECHTE `src/app/lib/space-cloud-delegation-sync.ts` samt
// echtem Grant-Cache (`space-cloud-delegation-cache.ts`) und echter
// Grant-Ausstellung (`space-cloud-delegation.ts`):
//
//   1) Diskriminator: ein `cloud-delegation`-Payload wird als solcher erkannt,
//      ein Voll-Sync- und ein Ordner-Schlüssel-Payload NICHT.
//   2) Verteiler-Seite: der Gründer stellt für jedes Mitglied einen EIGENEN
//      Grant aus; ein Empfänger ohne gelernten P-256-Schlüssel landet in
//      `skippedNoKey`, ohne die Verteilung an die anderen abzubrechen.
//   3) Empfänger-Seite: nur die eigene Nachricht geht auf.
//   4) DER TRAGENDE RIEGEL: der Grant IM Umschlag muss zum Umschlag passen.
//      Die Umschlag-Felder (`space_id`, `grantee_device_id`) sind ungedeckt —
//      wer die Nachricht in der Hand hat, schreibt sie um. Der Grant darin ist
//      es nicht. Ohne den Abgleich cachte ein Gerät einen Grant für ein FREMDES
//      Haus als seinen eigenen.
//   5) Erneuerung: ein jüngerer Grant (`issued_at`) ersetzt den gecachten, ein
//      verspätet eintreffender älterer NICHT.
//   6) Echtheit (1320): ein Grant, den nicht der lokal bekannte Gründer
//      signiert hat, wird nicht abgelegt — auch nicht, wenn er jünger ist und
//      den echten verdrängen würde; beim Lesen (`loadUsableDelegation`) gilt
//      der AKTUELLE Gründer. Die Kette selbst prüft
//      `tests/space-cloud-delegation.smoke.mjs` (Fälle 11–13); hier steht, dass
//      der Empfang sie auch aufruft.
//
// 1257m: Bis hierher importierte dieser Test NULL Zeilen App-Code — er
// reimplementierte Diskriminator, Grant-Ausstellung und PWv1-Wrap im Testfile
// und prüfte damit nur seine eigene Kopie. Keine Änderung am Modul konnte ihn
// rot machen (S7). Nachgebaut ist jetzt ausschliesslich die Umgebung:
// localStorage, IndexedDB (tests/indexeddb-shim.mjs), DOM. Der Live-Push
// (`sendSpaceSync`) laeuft echt ins Leere — er ist fire-and-forget.
//
// Gegenproben am ECHTEN Modul gefahren: siehe Gate-Eintrag.
//
// Lauf:  npx tsx tests/space-cloud-delegation-sync.smoke.mjs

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
globalThis.dispatchEvent = () => true;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.fetch = async () => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => ({}), text: async () => '' });

const { installIndexedDbShim } = await import('./indexeddb-shim.mjs');
installIndexedDbShim();

let failed = false;
const expect = (label, actual, expected) => {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) {
    console.error(`X ${label}\n  erwartet: ${e}\n  bekommen: ${a}`);
    failed = true;
  } else {
    console.log(`OK ${label}`);
  }
};

// Der Gründer braucht eine selbst-zertifizierende ID (Fingerabdruck seines
// Schlüssels) und muss im lokalen Haus als Gründer stehen — sonst ist sein
// Grant zu Recht nicht echt (1320).
const { deriveDeviceIdFromJwk } = await import('../src/app/auth/crypto.ts');
const MITGLIED_A = 'devMemberA';
const MITGLIED_B = 'devMemberB';
const UNGELERNT = 'devUnknown';
const SPACE = 's1';
const FREMDES_HAUS = 's2';
const CAP = 'manage';

async function keyPaar() {
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  return {
    publicKeyJwk: await crypto.subtle.exportKey('jwk', kp.publicKey),
    privateKeyJwk: await crypto.subtle.exportKey('jwk', kp.privateKey),
  };
}
const gruender = await keyPaar();
const GRUENDER = await deriveDeviceIdFromJwk(gruender.publicKeyJwk);
const a = await keyPaar();
const b = await keyPaar();

store.set('aregoland_identity', JSON.stringify({
  deviceId: GRUENDER, publicKeyJwk: gruender.publicKeyJwk, privateKeyJwk: gruender.privateKeyJwk,
  keyType: 'jwk', displayName: 'Gruender', createdAt: '2026-01-01T00:00:00.000Z',
}));
store.set('aregoland_spaces', JSON.stringify([{ id: SPACE, founderId: GRUENDER, members: [] }]));
store.set('aregoland_learned_identity_keys', JSON.stringify({
  [MITGLIED_A]: { jwk: a.publicKeyJwk, name: 'A', ts: 1 },
  [MITGLIED_B]: { jwk: b.publicKeyJwk, name: 'B', ts: 1 },
}));

const {
  isCloudDelegationMessage,
  distributeDelegation,
  applyIncomingCloudDelegation,
} = await import('../src/app/lib/space-cloud-delegation-sync.ts');
const { createDelegationGrant } = await import('../src/app/lib/space-cloud-delegation.ts');
const { encryptForRecipient } = await import('../src/app/lib/cross-owner-crypto.ts');
const { loadDelegation, loadUsableDelegation } = await import('../src/app/lib/space-cloud-delegation-cache.ts');

const signierSchluessel = { keyType: 'jwk', privateKeyJwk: gruender.privateKeyJwk };

/** Wrappt einen Grant für einen Empfänger — derselbe Weg, den das Modul
 *  intern geht (`wrapGrantForRecipient` ist modul-intern, die Krypto darunter
 *  ist die exportierte `encryptForRecipient`). */
async function wrapGrant(grant, empfaenger, empfaengerPub) {
  const blob = await encryptForRecipient(empfaenger, empfaengerPub, new TextEncoder().encode(JSON.stringify(grant)));
  const buf = new Uint8Array(await blob.arrayBuffer());
  return Buffer.from(buf).toString('base64');
}

// ── 1) Diskriminator ────────────────────────────────────────────────────────
expect('Diskriminator: Delegation erkannt',
  isCloudDelegationMessage({ kind: 'cloud-delegation', space_id: SPACE }), true);
expect('Diskriminator: Delegations-Anfrage erkannt',
  isCloudDelegationMessage({ kind: 'cloud-delegation', space_id: SPACE, op: 'request', requester_id: MITGLIED_A }), true);
expect('Diskriminator: Voll-Sync-Payload NICHT',
  isCloudDelegationMessage({ kind: 'space-sync', space_id: SPACE }), false);
expect('Diskriminator: Ordner-Schlüssel-Payload NICHT',
  isCloudDelegationMessage({ kind: 'cloud-folder-key', space_id: SPACE }), false);
expect('Diskriminator: null NICHT', isCloudDelegationMessage(null), false);

// ── 2) Verteiler-Seite ──────────────────────────────────────────────────────
{
  const res = await distributeDelegation({
    spaceId: SPACE,
    granteeDeviceIds: [MITGLIED_A, MITGLIED_B, UNGELERNT, GRUENDER],
    capabilities: [CAP],
    signingKey: signierSchluessel,
    founderDeviceId: GRUENDER,
    founderPublicKeyJwk: gruender.publicKeyJwk,
  });
  expect('Verteiler: beide gelernten Mitglieder bekommen einen Grant',
    [...res.delivered].sort(), [MITGLIED_A, MITGLIED_B].sort());
  expect('Verteiler: Mitglied ohne gelernten Schlüssel wird zurückgehalten',
    res.skippedNoKey, [UNGELERNT]);
  expect('Verteiler: der Gründer braucht keinen Grant',
    res.delivered.includes(GRUENDER), false);
}

// ── 3)+4) Empfänger-Seite ───────────────────────────────────────────────────
{
  const grantA = await createDelegationGrant({
    spaceId: SPACE, granteeDeviceId: MITGLIED_A, capabilities: [CAP],
    signingKey: signierSchluessel, founderDeviceId: GRUENDER, founderPublicKeyJwk: gruender.publicKeyJwk,
  });
  const grantB = await createDelegationGrant({
    spaceId: SPACE, granteeDeviceId: MITGLIED_B, capabilities: [CAP],
    signingKey: signierSchluessel, founderDeviceId: GRUENDER, founderPublicKeyJwk: gruender.publicKeyJwk,
  });
  const blobA = await wrapGrant(grantA, MITGLIED_A, a.publicKeyJwk);
  const blobB = await wrapGrant(grantB, MITGLIED_B, b.publicKeyJwk);

  const umschlag = (empfaenger, blob, spaceId = SPACE) => ({
    kind: 'cloud-delegation', space_id: spaceId, grantee_device_id: empfaenger,
    wrapped_blob: blob, set_by: GRUENDER, set_at: '2026-03-01T00:00:00.000Z',
  });

  expect('A nimmt den an A ausgestellten Grant an',
    await applyIncomingCloudDelegation(umschlag(MITGLIED_A, blobA), MITGLIED_A, a.privateKeyJwk), true);
  const gecacht = await loadDelegation(SPACE, MITGLIED_A);
  expect('… und er liegt im Cache', gecacht?.grantee_device_id, MITGLIED_A);

  expect('A lehnt die an B adressierte Nachricht ab',
    await applyIncomingCloudDelegation(umschlag(MITGLIED_B, blobB), MITGLIED_A, a.privateKeyJwk), false);

  // ── DER TRAGENDE RIEGEL: Umschlag umgeschrieben, Grant unverändert ────────
  // Der Grant IST für A ausgestellt, aber für ein FREMDES Haus. Der Umschlag
  // behauptet das eigene Haus. Nur der Innen-Abgleich hält das auf.
  const grantFremdesHaus = await createDelegationGrant({
    spaceId: FREMDES_HAUS, granteeDeviceId: MITGLIED_A, capabilities: [CAP],
    signingKey: signierSchluessel, founderDeviceId: GRUENDER, founderPublicKeyJwk: gruender.publicKeyJwk,
  });
  const blobFremd = await wrapGrant(grantFremdesHaus, MITGLIED_A, a.publicKeyJwk);
  expect('Grant für ein FREMDES Haus wird nicht als eigener gecacht',
    await applyIncomingCloudDelegation(umschlag(MITGLIED_A, blobFremd), MITGLIED_A, a.privateKeyJwk), false);
  expect('… und im fremden Haus liegt danach nichts',
    await loadDelegation(FREMDES_HAUS, MITGLIED_A), null);

  // Grant auf B ausgestellt, Umschlag auf A umgeschrieben, für A gewrappt:
  // der Adressierungs-Riegel greift NICHT, nur der Innen-Abgleich.
  const grantAufB = await createDelegationGrant({
    spaceId: SPACE, granteeDeviceId: MITGLIED_B, capabilities: [CAP],
    signingKey: signierSchluessel, founderDeviceId: GRUENDER, founderPublicKeyJwk: gruender.publicKeyJwk,
  });
  const blobAufBfuerA = await wrapGrant(grantAufB, MITGLIED_A, a.publicKeyJwk);
  expect('Grant, der auf B lautet, wird von A nicht als eigener gecacht',
    await applyIncomingCloudDelegation(umschlag(MITGLIED_A, blobAufBfuerA), MITGLIED_A, a.privateKeyJwk), false);

  // ── 5) Erneuerung: jünger ersetzt, älter nicht ────────────────────────────
  const jung = await createDelegationGrant({
    spaceId: SPACE, granteeDeviceId: MITGLIED_A, capabilities: [CAP],
    signingKey: signierSchluessel, founderDeviceId: GRUENDER, founderPublicKeyJwk: gruender.publicKeyJwk,
    now: grantA.issued_at + 10_000,
  });
  await applyIncomingCloudDelegation(umschlag(MITGLIED_A, await wrapGrant(jung, MITGLIED_A, a.publicKeyJwk)), MITGLIED_A, a.privateKeyJwk);
  expect('ein jüngerer Grant ersetzt den gecachten',
    (await loadDelegation(SPACE, MITGLIED_A))?.issued_at, jung.issued_at);

  const alt = await createDelegationGrant({
    spaceId: SPACE, granteeDeviceId: MITGLIED_A, capabilities: [CAP],
    signingKey: signierSchluessel, founderDeviceId: GRUENDER, founderPublicKeyJwk: gruender.publicKeyJwk,
    now: grantA.issued_at - 10_000,
  });
  await applyIncomingCloudDelegation(umschlag(MITGLIED_A, await wrapGrant(alt, MITGLIED_A, a.publicKeyJwk)), MITGLIED_A, a.privateKeyJwk);
  expect('ein verspätet eintreffender ÄLTERER Grant verdrängt ihn NICHT',
    (await loadDelegation(SPACE, MITGLIED_A))?.issued_at, jung.issued_at);

  // ── 6) Echtheit: selbst ausgestellt, jünger — wird nicht abgelegt ─────────
  // Jeder, der einen Haus-Sync-Umschlag zustellen kann, könnte so einen Grant
  // schicken; mit jüngerem `issued_at` verdrängte er den echten.
  const selbst = await createDelegationGrant({
    spaceId: SPACE, granteeDeviceId: MITGLIED_A, capabilities: [CAP],
    signingKey: { keyType: 'jwk', privateKeyJwk: a.privateKeyJwk },
    founderDeviceId: GRUENDER, founderPublicKeyJwk: a.publicKeyJwk,
    now: jung.issued_at + 10_000,
  });
  expect('ein nicht vom Gründer signierter Grant wird abgelehnt',
    await applyIncomingCloudDelegation(umschlag(MITGLIED_A, await wrapGrant(selbst, MITGLIED_A, a.publicKeyJwk)), MITGLIED_A, a.privateKeyJwk), false);
  expect('… und der echte bleibt im Cache',
    (await loadDelegation(SPACE, MITGLIED_A))?.issued_at, jung.issued_at);

  // Beim Lesen wird erneut gegen den AKTUELLEN Gründer geprüft: nach einem
  // Gründer-Wechsel schaltet der alte Grant keinen Knopf mehr frei.
  expect('loadUsableDelegation liefert den echten Grant',
    (await loadUsableDelegation(SPACE, MITGLIED_A, CAP))?.issued_at, jung.issued_at);
  store.set('aregoland_spaces', JSON.stringify([{ id: SPACE, founderId: MITGLIED_B, members: [] }]));
  expect('… nach einem Gründer-Wechsel nicht mehr',
    await loadUsableDelegation(SPACE, MITGLIED_A, CAP), null);
  store.set('aregoland_spaces', JSON.stringify([{ id: SPACE, founderId: GRUENDER, members: [] }]));
}

console.log(failed ? '\nFEHLGESCHLAGEN' : '\nAlle Prüfungen bestanden.');
process.exit(failed ? 1 : 0);
