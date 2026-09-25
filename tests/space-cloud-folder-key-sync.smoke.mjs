// Aufgabe 418f — Smoke-Test für die Ordner-Schlüssel-Verteilung über die
// Haus-Sync (Wolke-Krypto Schritt 2/5).
//
// Geprüft wird das ECHTE `src/app/lib/space-cloud-folder-key-sync.ts` samt
// echtem Schlüssel-Cache (`space-cloud-folder-key-cache.ts`):
//
//   1) Diskriminator: ein `cloud-folder-key`-Payload wird als solcher erkannt,
//      ein Voll-Sync-Payload NICHT (sonst liefe der Schlüssel durch den
//      Voll-Sync-Merge und der Ordner-Schlüssel durch den Schlüssel-Pfad).
//   2) Verteiler-Seite: `distributeFolderKey` wrappt für jeden Empfänger mit
//      GELERNTEM P-256-Schlüssel einzeln; ein Empfänger ohne gelernten
//      Schlüssel wird ZURÜCKGEHALTEN (`skippedNoKey`) statt roh mitzureisen.
//      Der Verteiler cached seinen eigenen Schlüssel direkt.
//   3) Empfänger-Seite: `applyIncomingCloudFolderKey` öffnet NUR die eigene
//      Nachricht. Hier hängen ZWEI Riegel hintereinander, und sie liefern
//      dasselbe `false` — am Ergebnis allein ist keiner von beiden zu messen:
//        a) Adressierung (`recipient_device_id !== myDeviceId`) — greift zuerst.
//        b) Krypto (`unwrapFolderKey`) — hält auch allein.
//      Weil `sendSpaceSync` einen Zustand auf ALLE Geräte des Ziels auffächert,
//      erreicht jedes Gerät auch die Nachrichten seiner Geschwister; Riegel (a)
//      ist der Filter davor, (b) das Schloss. Getrennt messbar sind sie nur am
//      ZWISCHENSTAND: greift (a), wird gar nicht erst entpackt (kein Warn-Log);
//      fällt (a) weg, versucht das Gerät jeden Fremd-Blob zu öffnen. Ein Test,
//      der nur `false` prüft, bliebe beim Ausbau von (a) grün — nachgemessen,
//      siehe Gate-Eintrag.
//   4) Generationen: nach einer Rotation gewinnt die JÜNGSTE Generation, und
//      zwar unabhängig von der ANKUNFTS-Reihenfolge — die steuert in der App
//      niemand. Die alte Generation bleibt erhalten (alte Dateien lesbar).
//
// 1257j: Bis hierher importierte dieser Test NULL Zeilen App-Code — er
// reimplementierte PWv1-Wrap, Diskriminator und Generations-Wahl direkt auf
// WebCrypto und prüfte damit nur seine eigene Kopie. Keine Änderung am Modul
// konnte ihn rot machen. Ein Test, der beim Kaputtmachen des Geprüften grün
// bleibt, belegt nichts (S7). Die Kopf-Begründung („Netz-/IndexedDB-/libsignal-
// Schichten in Node nicht nachstellbar") trug nicht: `npx tsx` lädt das Modul
// samt `@/`-Alias, IndexedDB wird als UMGEBUNG gestellt (tests/indexeddb-shim.mjs).
//
// Nachgebaut ist ausschliesslich die Umgebung: localStorage, IndexedDB, DOM.
// Der Live-Push (`sendSpaceSync`) laeuft echt ins Leere — `distributeFolderKey`
// ist fire-and-forget, das WRAPPEN davor ist die geprueffte Arbeit.
//
// Gegenproben am ECHTEN Modul gefahren: siehe Gate-Eintrag.
//
// Lauf:  npx tsx tests/space-cloud-folder-key-sync.smoke.mjs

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

const GRUENDER = 'devFounder';
const LESER_A = 'devReaderA';
const LESER_B = 'devReaderB';
const UNGELERNT = 'devUnknown';

/** Ein Identitäts-Keypair, wie die App es hält (P-256, JWK-Export). */
async function keyPaar() {
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  return {
    publicKeyJwk: await crypto.subtle.exportKey('jwk', kp.publicKey),
    privateKeyJwk: await crypto.subtle.exportKey('jwk', kp.privateKey),
  };
}

const a = await keyPaar();
const b = await keyPaar();

store.set('aregoland_identity', JSON.stringify({
  deviceId: GRUENDER, publicKeyJwk: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y' },
  keyType: 'jwk', displayName: 'Gruender', createdAt: '2026-01-01T00:00:00.000Z',
}));
// Gelernte P-256-Schlüssel: A und B ja, UNGELERNT bewusst nicht.
store.set('aregoland_learned_identity_keys', JSON.stringify({
  [LESER_A]: { jwk: a.publicKeyJwk, name: 'A', ts: 1 },
  [LESER_B]: { jwk: b.publicKeyJwk, name: 'B', ts: 1 },
}));

const {
  isCloudFolderKeyMessage,
  distributeFolderKey,
  applyIncomingCloudFolderKey,
} = await import('../src/app/lib/space-cloud-folder-key-sync.ts');
const {
  generateFolderKey,
  wrapFolderKeyForRecipient,
} = await import('../src/app/lib/space-cloud-folder-key.ts');
const {
  loadLatestFolderKey,
  loadAllFolderKeyGenerationsForSpace,
} = await import('../src/app/lib/space-cloud-folder-key-cache.ts');

const hex = (bytes) => Buffer.from(bytes).toString('hex');

// ── 1) Diskriminator ────────────────────────────────────────────────────────
expect('Diskriminator: Ordner-Schlüssel erkannt',
  isCloudFolderKeyMessage({ kind: 'cloud-folder-key', space_id: 's1' }), true);
expect('Diskriminator: Schlüssel-Anfrage erkannt',
  isCloudFolderKeyMessage({ kind: 'cloud-folder-key', space_id: 's1', op: 'request', requester_id: LESER_A }), true);
expect('Diskriminator: Voll-Sync-Payload NICHT',
  isCloudFolderKeyMessage({ kind: 'space-sync', space_id: 's1' }), false);
expect('Diskriminator: null NICHT', isCloudFolderKeyMessage(null), false);

// ── 2) Verteiler-Seite ──────────────────────────────────────────────────────
{
  const SPACE = 'sVerteil';
  const schluessel = generateFolderKey();
  const res = await distributeFolderKey({
    spaceId: SPACE,
    folderId: 'ordner1',
    folderKey: schluessel,
    recipientDeviceIds: [LESER_A, LESER_B, UNGELERNT, GRUENDER],
    founderDeviceId: GRUENDER,
  });
  expect('Verteiler: an beide gelernten Empfänger verteilt',
    [...res.delivered].sort(), [LESER_A, LESER_B].sort());
  expect('Verteiler: Empfänger ohne gelernten Schlüssel wird zurückgehalten',
    res.skippedNoKey, [UNGELERNT]);
  expect('Verteiler: sich selbst nicht in der Empfänger-Liste',
    res.delivered.includes(GRUENDER), false);

  const eigener = await loadLatestFolderKey(SPACE, 'ordner1');
  expect('Verteiler cached seinen eigenen Schlüssel',
    eigener && hex(eigener.keyBytes), hex(schluessel.keyBytes));
}

// ── 3) Empfänger-Seite: nur die eigene Nachricht geht auf ───────────────────
{
  const SPACE = 'sEmpfang';
  const schluessel = generateFolderKey();
  const fuerA = await wrapFolderKeyForRecipient(schluessel, LESER_A, a.publicKeyJwk);
  const fuerB = await wrapFolderKeyForRecipient(schluessel, LESER_B, b.publicKeyJwk);

  const nachricht = (empfaenger, blob) => ({
    kind: 'cloud-folder-key', space_id: SPACE, folder_id: 'ordner1',
    key_id: schluessel.keyId, wrapped_blob: blob,
    recipient_device_id: empfaenger, set_by: GRUENDER, set_at: '2026-03-01T00:00:00.000Z',
  });

  // Der Zwischenstand: das Modul meldet einen gescheiterten Entpack-Versuch per
  // console.warn. Kein Warn = es hat gar nicht erst entpackt (Riegel a).
  const echteWarnung = console.warn;
  let entpackVersuche = 0;
  console.warn = (...args) => {
    if (String(args[0]).includes('[folder-key]')) entpackVersuche++;
    else echteWarnung(...args);
  };
  const mitZaehler = async (msg) => {
    entpackVersuche = 0;
    const ok = await applyIncomingCloudFolderKey(msg, LESER_A, a.privateKeyJwk);
    return { ok, versuche: entpackVersuche };
  };

  // a) Die eigene Nachricht: geht auf und landet byte-identisch im Cache.
  const eigen = await mitZaehler(nachricht(LESER_A, fuerA));
  expect('A nimmt die an A adressierte Nachricht an', eigen.ok, true);
  const gecacht = await loadLatestFolderKey(SPACE, 'ordner1');
  expect('A hat denselben Ordner-Schlüssel im Cache',
    gecacht && hex(gecacht.keyBytes), hex(schluessel.keyBytes));

  // b) Adressierungs-Riegel — allein am Ergebnis NICHT messbar (die Krypta
  //    lieferte dasselbe false). Gemessen wird darum, dass gar nicht erst
  //    entpackt wurde.
  const fremd = await mitZaehler(nachricht(LESER_B, fuerB));
  expect('A lehnt die an B adressierte Nachricht ab', fremd.ok, false);
  expect('A versucht den Fremd-Blob erst gar nicht zu entpacken', fremd.versuche, 0);

  // c) Krypto-Riegel: B's Blob auf A umadressiert — Riegel (a) greift hier
  //    NICHT mehr, es wird entpackt, und das Schloss hält allein.
  const umadressiert = await mitZaehler(nachricht(LESER_A, fuerB));
  expect('A öffnet B\'s Blob auch als eigener Empfänger NICHT', umadressiert.ok, false);
  expect('… und hat es dafür wirklich versucht (Krypto hielt, nicht die Adresse)',
    umadressiert.versuche, 1);

  console.warn = echteWarnung;
}

// ── 4) Generationen: jüngste gewinnt, Ankunfts-Reihenfolge egal ─────────────
{
  const SPACE = 'sRotation';
  const alt = generateFolderKey();
  const neu = generateFolderKey();
  const blobAlt = await wrapFolderKeyForRecipient(alt, LESER_A, a.publicKeyJwk);
  const blobNeu = await wrapFolderKeyForRecipient(neu, LESER_A, a.publicKeyJwk);

  const nachricht = (schluessel, blob, setAt) => ({
    kind: 'cloud-folder-key', space_id: SPACE, folder_id: 'ordner1',
    key_id: schluessel.keyId, wrapped_blob: blob,
    recipient_device_id: LESER_A, set_by: GRUENDER, set_at: setAt,
  });

  // Verdrehte Ankunft: die NEUE Generation kommt ZUERST an, die alte danach.
  // Diese Reihenfolge steuert in der App niemand — sie darf nichts entscheiden.
  await applyIncomingCloudFolderKey(nachricht(neu, blobNeu, '2026-06-01T00:00:00.000Z'), LESER_A, a.privateKeyJwk);
  await applyIncomingCloudFolderKey(nachricht(alt, blobAlt, '2026-01-01T00:00:00.000Z'), LESER_A, a.privateKeyJwk);

  const jetzt = await loadLatestFolderKey(SPACE, 'ordner1');
  expect('jüngste Generation gewinnt, auch bei verdrehter Ankunft',
    jetzt && hex(jetzt.keyBytes), hex(neu.keyBytes));

  const alle = await loadAllFolderKeyGenerationsForSpace(SPACE);
  expect('die alte Generation bleibt erhalten (alte Dateien lesbar)',
    alle.map((g) => hex(g.folderKey.keyBytes)).sort().join('|'),
    [hex(alt.keyBytes), hex(neu.keyBytes)].sort().join('|'));

  // 2373c: the OTHER arrival order too — old first, new after. With only the
  // reversed order above, a cache that simply returns its first stored row
  // (the sort dropped) stays green; the store's own row order decides then.
  // Both orders together leave the choice to `setAt` alone.
  const SPACE2 = 'sRotationInOrder';
  const inOrder = (schluessel, blob, setAt) => ({ ...nachricht(schluessel, blob, setAt), space_id: SPACE2 });
  const alt2 = generateFolderKey();
  const neu2 = generateFolderKey();
  const okAlt = await applyIncomingCloudFolderKey(inOrder(alt2, await wrapFolderKeyForRecipient(alt2, LESER_A, a.publicKeyJwk), '2026-01-01T00:00:00.000Z'), LESER_A, a.privateKeyJwk);
  const okNeu = await applyIncomingCloudFolderKey(inOrder(neu2, await wrapFolderKeyForRecipient(neu2, LESER_A, a.publicKeyJwk), '2026-06-01T00:00:00.000Z'), LESER_A, a.privateKeyJwk);
  expect('in-order arrival: both generations are accepted', [okAlt, okNeu], [true, true]);
  const jetzt2 = await loadLatestFolderKey(SPACE2, 'ordner1');
  expect('newest generation wins with in-order arrival as well',
    jetzt2 && hex(jetzt2.keyBytes), hex(neu2.keyBytes));
}

console.log(failed ? '\nFEHLGESCHLAGEN' : '\nAlle Prüfungen bestanden.');
process.exit(failed ? 1 : 0);
