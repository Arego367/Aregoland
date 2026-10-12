// Aufgabe 548l — Smoke-Test für die client-direkte Cross-Owner-Zustellung
// (Patienten-Kopie Haus → eigene Wolke des Mitglieds, Option A). Der A6b-
// Server-Abbau (524cs) hat /space-cloud-file/cross-owner/upload-urls + /commit
// entfernt; die Kopie reist jetzt P2P über den Haus-Sync-Envelope (Angebot →
// Annahme → Chunks → Bestätigung) und landet in der EIGENEN Wolke des Mitglieds.
//
// Geprüft wird das ECHTE `src/app/lib/cross-owner-delivery.ts` zusammen mit dem
// echten Ablage-Weg aus `cloud-api.ts`:
//
//   1) Diskriminator `isCrossOwnerDeliveryMessage`.
//   2) Outbox-Reducer, END-ZU-END über `sendCrossOwnerCopy` gefahren:
//      enqueue → 'pending'; `reject/no_cloud` → Status 'no_cloud' und der
//      Auftrag BLEIBT liegen; `ack` → Auftrag entfernt; keine Antwort
//      (Empfänger offline) → bleibt 'pending' und geht NICHT verloren.
//   3) Empfänger-Entscheid + Reassemblierung: ohne eigene Wolke wird nichts
//      abgelegt — und die Absage kommt SOFORT auf das Angebot, die Datei reist
//      erst gar nicht (am Ergebnis allein nicht messbar: ohne den frühen Riegel
//      sagt der Empfänger zu, nimmt alles entgegen und meldet DANN den
//      Fehlschlag; abgelegt wird auch dann nichts). MIT eigener Wolke setzt der
//      Empfänger die Chunks zusammen und
//      die Datei landet mit ihren Herkunfts-Markern (`source_space_id`) im
//      eigenen Index — auch bei VERDREHTER Chunk-Reihenfolge, die im Netz
//      niemand steuert.
//   4) Idempotenz: dieselbe deliveryId ein zweites Mal legt NICHT doppelt ab
//      (ein verlorenes `ack` darf keine zweite Datei erzeugen).
//
// 1257aa: Bis hierher importierte dieser Test NULL Zeilen App-Code — er baute
// Chunking und Outbox-Reducer im Testfile nach und prüfte damit nur seine
// eigene Kopie. Keine Änderung am Modul konnte ihn rot machen (S7). Die
// Kopf-Begründung („hängt an localStorage, crypto.subtle, der libsignal-Haus-
// Sync und der eigenen Wolke — in Node nicht nachstellbar") trug nicht.
//
// Nachgebaut ist ausschliesslich die UMGEBUNG: localStorage, DOM, und `fetch`
// als Speicher-Gegenstelle. Die libsignal-Sync laeuft echt ins Leere — die
// Antworten des Empfaengers werden darum direkt in den Empfangs-Eingang des
// Moduls gegeben (`applyIncomingCrossOwnerDelivery` routet sie selbst an die
// laufende Sendung); genau diesen Weg geht die App auch.
//
// Gegenproben am ECHTEN Modul gefahren: siehe Gate-Eintrag.
//
// Lauf:  npx tsx tests/space-cloud-cross-owner.smoke.mjs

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
// Speicher-Gegenstelle: jeder Zugriff wird mitgeschrieben. `Headers` echt, weil
// der Speicher-Adapter die Antwort-Kopfzeilen durchgeht.
const netz = [];
globalThis.fetch = async (url) => {
  netz.push(String(url));
  return { ok: true, status: 200, headers: new Headers(), json: async () => ({}), text: async () => '', arrayBuffer: async () => new ArrayBuffer(0) };
};

// Die Antworten des Empfaengers reisen libsignal-verschluesselt und sind hier
// nicht lesbar — HOERBAR sind sie aber: jeder Sendeversuch meldet sich, wenn er
// scheitert. Daraus wird kein Urteil gezogen, sondern nur eine Schranke: „die
// Antwort ist raus" — damit der Test auf das Eintreffen warten kann statt auf
// eine Frist. WAS geantwortet wurde, steht hier nicht drin und wird an anderen
// Groessen gemessen (siehe Abschnitt 3a2).
//
// Gezaehlt wird PRO ZIEL, und das ist nicht kosmetisch (1539): in derselben
// Datei laufen auch die Sendungen der Absender-Seite (Ziel `devPatient`), und
// die gehen fire-and-forget raus — ihre Fehlmeldung faellt an, wann die
// Maschine dazu kommt. Ein Zaehler ueber ALLE Ziele nahm sie mit, sobald sie
// verspaetet ankam: aus 1 wurden 2 oder 3, ohne dass der Empfaenger je zweimal
// geantwortet haette. Gemessen (1539a): die Nachzuegler trugen ausnahmslos
// `ziel=devPatient`, der Empfaenger-Zaehler `devHouse` stand in denselben
// Laeufen korrekt auf 1.
const antwortenJeZiel = new Map();
{
  const warn = console.warn, err = console.error;
  const zaehle = (weiter) => (...args) => {
    // `space-sync-crypto.ts` meldet („[space-sync] … fehlgeschlagen fuer", ziel, fehler).
    if (String(args[0]).includes('[space-sync]')) {
      const ziel = String(args[1]);
      antwortenJeZiel.set(ziel, (antwortenJeZiel.get(ziel) ?? 0) + 1);
      return;
    }
    weiter(...args);
  };
  console.warn = zaehle(warn);
  console.error = zaehle(err);
}
const antwortenAn = (ziel) => antwortenJeZiel.get(ziel) ?? 0;

/** Wartet, bis das Ziel `mindestens` Antworten gemeldet hat — auf den ZUSTAND,
 *  nicht auf die Uhr. Die Frist ist eine Notbremse gegen ein Haengen, keine
 *  Wartezeit-Annahme: laeuft sie ab, steht der Zaehler zu niedrig und die
 *  Pruefung danach wird rot. Sie kann also keinen Fehler zudecken. */
async function warteAufAntworten(ziel, mindestens, grenzeMs = 20000) {
  const bis = Date.now() + grenzeMs;
  while (antwortenAn(ziel) < mindestens && Date.now() < bis) {
    await new Promise((r) => setTimeout(r, 5));
  }
  return antwortenAn(ziel);
}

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

const ICH = 'devMember';        // dieses Gerät (Empfänger der Kopie)
const HAUS_GERAET = 'devHouse'; // das sendende Haus-Gerät
const SPACE = 's1';
const ts = '2026-01-01T00:00:00.000Z';

async function keyPaar() {
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  return {
    publicKeyJwk: await crypto.subtle.exportKey('jwk', kp.publicKey),
    privateKeyJwk: await crypto.subtle.exportKey('jwk', kp.privateKey),
  };
}
const ich = await keyPaar();

store.set('aregoland_identity', JSON.stringify({
  deviceId: ICH, publicKeyJwk: ich.publicKeyJwk, privateKeyJwk: ich.privateKeyJwk,
  keyType: 'jwk', displayName: 'Mitglied', createdAt: ts,
}));
// 2949 (H4): the receiver only accepts copies from a member of a house both
// devices share, and the origin label comes from its own house record.
store.set('aregoland_spaces', JSON.stringify([
  { id: SPACE, name: 'Praxis', founderId: HAUS_GERAET, members: [{ deviceId: ICH }] },
]));

/** Eigene Wolke an-/abschalten: ein Top-Ordner mit direkt-fähiger, aufgelöster
 *  Position IST die eigene Wolke (`hasOwnCloudInbox` fragt genau das). */
const eigeneWolke = (an) => {
  store.set('aregoland_cloud_index_folders', JSON.stringify(
    an ? [{ id: 'meinTop', name: 'Meine Wolke', parentFolderId: null, updatedAt: ts }] : [],
  ));
  store.set('aregoland_cloud_index_providers', JSON.stringify(
    an ? [{ id: 'meinTop:0', provider: 'custom-s3', config: { endpoint: 'https://speicher.example', bucket: 'eimer', region: 'eu' }, updatedAt: ts }] : [],
  ));
  store.set('aregoland_cloud_folder_secrets', JSON.stringify(
    an ? [{ id: 'meinTop:0', folderId: 'meinTop', position: 0, secrets: { accessKey: 'AK', secretKey: 'SK' }, updatedAt: ts }] : [],
  ));
};
const dateienImIndex = () => JSON.parse(store.get('aregoland_cloud_index_files') ?? '[]');

const {
  isCrossOwnerDeliveryMessage,
  sendCrossOwnerCopy,
  applyIncomingCrossOwnerDelivery,
  listCrossOwnerOutbox,
} = await import('../src/app/lib/cross-owner-delivery.ts');
const { encryptStringForRecipient, encryptForRecipient } = await import('../src/app/lib/cross-owner-crypto.ts');

// ── 1) Diskriminator ────────────────────────────────────────────────────────
expect('Diskriminator: eigene Nutzlast erkannt',
  isCrossOwnerDeliveryMessage({ kind: 'cross-owner-delivery', space_id: SPACE, deliveryId: 'd1', op: 'offer' }), true);
expect('Diskriminator: fremde Nutzlast NICHT',
  isCrossOwnerDeliveryMessage({ kind: 'space-cloud-relay', space_id: SPACE, deliveryId: 'd1', op: 'offer' }), false);
expect('Diskriminator: null NICHT', isCrossOwnerDeliveryMessage(null), false);

// ── 2) Outbox-Reducer, end-zu-end ───────────────────────────────────────────
const empfaenger = await keyPaar();
/** Wartet, bis der Auftrag in der Outbox liegt — er wird VOR dem Zustellversuch
 *  eingetragen, also lange vor dessen Ausgang (der Versuch selbst laeuft bei
 *  einem stummen Empfaenger 8 s). Gewartet wird nur auf die Krypto davor. */
async function warteAufOutbox(mindestens = 1, grenzeMs = 4000) {
  const bis = Date.now() + grenzeMs;
  while (Date.now() < bis) {
    if (listCrossOwnerOutbox().length >= mindestens) return listCrossOwnerOutbox();
    await new Promise((r) => setTimeout(r, 10));
  }
  return listCrossOwnerOutbox();
}

async function sendeUndAntworte(antwort) {
  const lauf = sendCrossOwnerCopy({
    recipientDeviceId: 'devPatient', recipientName: 'Patient',
    recipientPublicKeyJwk: empfaenger.publicKeyJwk,
    spaceId: SPACE, spaceName: 'Praxis', sourceSpaceFileId: 'hausdatei-1', fileName: 'befund.pdf',
    mimeType: 'application/pdf', plaintext: new TextEncoder().encode('BEFUND').buffer,
  });
  // Der Auftrag liegt in der Outbox, BEVOR der Zustellversuch beginnt.
  const offen = await warteAufOutbox();
  const id = offen[offen.length - 1]?.deliveryId;
  if (antwort) {
    await applyIncomingCrossOwnerDelivery(
      { kind: 'cross-owner-delivery', space_id: SPACE, deliveryId: id, ...antwort }, 'devPatient',
    );
  }
  return { ergebnis: await lauf, id };
}

{
  store.set('aregoland_cross_owner_outbox', '[]');
  const lauf = sendCrossOwnerCopy({
    recipientDeviceId: 'devPatient', recipientName: 'Patient',
    recipientPublicKeyJwk: empfaenger.publicKeyJwk,
    spaceId: SPACE, spaceName: 'Praxis', sourceSpaceFileId: 'hausdatei-1', fileName: 'befund.pdf',
    mimeType: 'application/pdf', plaintext: new TextEncoder().encode('BEFUND').buffer,
  });
  const offen = await warteAufOutbox();
  expect('enqueue: der Auftrag liegt in der Outbox, bevor der Versuch ausgeht', offen.length, 1);
  expect('enqueue: Status pending', offen[0]?.status, 'pending');
  // 3229b: die Kopie nennt die Haus-Datei, sonst trifft die Lösch-Anfrage nichts.
  expect('enqueue: die Kopie nennt die Haus-Datei', offen[0]?.sourceSpaceFileId, 'hausdatei-1');
  await applyIncomingCrossOwnerDelivery(
    { kind: 'cross-owner-delivery', space_id: SPACE, deliveryId: offen[0].deliveryId, op: 'reject', reason: 'no_cloud' }, 'devPatient',
  );
  expect('reject/no_cloud: das Ergebnis sagt no_cloud', await lauf, 'no_cloud');
  const danach = listCrossOwnerOutbox();
  expect('reject/no_cloud: der Auftrag BLEIBT liegen', danach.length, 1);
  expect('reject/no_cloud: Status no_cloud', danach[0]?.status, 'no_cloud');
}

{
  store.set('aregoland_cross_owner_outbox', '[]');
  const { ergebnis } = await sendeUndAntworte({ op: 'ack' });
  expect('ack: das Ergebnis sagt sent', ergebnis, 'sent');
  expect('ack: der Auftrag ist aus der Outbox raus', listCrossOwnerOutbox().length, 0);
}

// ── 3) Empfänger-Seite ──────────────────────────────────────────────────────
/** Baut ein echtes Angebot samt Chunks — verschlüsselt mit dem ECHTEN
 *  Krypto-Modul für dieses Gerät. */
async function angebotFuerMich(deliveryId, klartext) {
  const blob = await encryptForRecipient(ICH, ich.publicKeyJwk, new TextEncoder().encode(klartext));
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const b64 = (u8) => Buffer.from(u8).toString('base64');
  return {
    offer: {
      kind: 'cross-owner-delivery', space_id: SPACE, deliveryId, op: 'offer',
      sourceSpaceFileId: 'xown-1',
      encName: await encryptStringForRecipient(ICH, ich.publicKeyJwk, 'befund.pdf'),
      encSourceSpaceName: await encryptStringForRecipient(ICH, ich.publicKeyJwk, 'Praxis'),
      mimeType: 'application/pdf', plaintextSize: klartext.length, totalBytes: bytes.length,
    },
    // Bewusst in ZWEI Stücken, damit die Reassemblierung wirklich etwas zu tun hat.
    chunks: [
      { kind: 'cross-owner-delivery', space_id: SPACE, deliveryId, op: 'chunk', seq: 0, data: b64(bytes.subarray(0, Math.floor(bytes.length / 2))), last: false },
      { kind: 'cross-owner-delivery', space_id: SPACE, deliveryId, op: 'chunk', seq: 1, data: b64(bytes.subarray(Math.floor(bytes.length / 2))), last: true },
    ],
  };
}

{
  // a) OHNE eigene Wolke: nichts wird abgelegt.
  eigeneWolke(false);
  store.set('aregoland_cloud_index_files', '[]');
  store.set('aregoland_cross_owner_received', '[]');
  const { offer, chunks } = await angebotFuerMich('d-ohne', 'GEHEIMER BEFUND');
  await applyIncomingCrossOwnerDelivery(offer, HAUS_GERAET);
  for (const c of chunks) await applyIncomingCrossOwnerDelivery(c, HAUS_GERAET);
  expect('ohne eigene Wolke wird nichts abgelegt', dateienImIndex().length, 0);
}

{
  // a2) Derselbe Fall, aber gemessen wird der FRUEHE Riegel — dass die Absage
  //     schon auf das ANGEBOT faellt und die Datei erst gar nicht reist.
  //
  //     Am Ergebnis von (a) allein ist das nicht messbar: faellt der Riegel weg,
  //     sagt der Empfaenger erst zu, nimmt die ganze Datei entgegen und meldet
  //     DANN den Fehlschlag — abgelegt wird auch dann nichts.
  //
  //     Gemessen wurde das bis 1539 als ZAHL der Antworten (einmal statt
  //     zweimal), abgelesen nach zwei festen Pausen. Das hing an der Uhr und
  //     fiel im Gate um (2 von 3 Laeufen), und die Zahl war ausserdem nicht
  //     zu retten: Antwort und Zaun sind in ihr nicht auseinanderzuhalten.
  //
  //     Stattdessen wird die GROESSE gewechselt, die die Maschinenlast nicht
  //     bewegt: die Wolke geht NACH dem Angebot an — genau der Fall, den das
  //     Modul selbst kennt („Wolke zwischenzeitlich weg", umgekehrt). Wurde das
  //     Angebot rundheraus abgelehnt, gibt es keine laufende Sendung mehr, in
  //     die die Stuecke fallen koennten: der Index bleibt leer, egal wie schnell
  //     oder langsam die Maschine ist. Wurde es dagegen angenommen, setzt der
  //     Empfaenger sie zusammen und legt sie ab — und der Index steht auf 1.
  //     `applyIncomingCrossOwnerDelivery` wartet dabei auf `finalizeReceive`,
  //     und die legt ab, bevor sie zurueckkehrt: der Wert ist fertig, wenn die
  //     Zeile ihn liest.
  eigeneWolke(false);
  store.set('aregoland_cloud_index_files', '[]');
  store.set('aregoland_cross_owner_received', '[]');
  const { offer, chunks } = await angebotFuerMich('d-ohne-spaet', 'GEHEIMER BEFUND');

  antwortenJeZiel.set(HAUS_GERAET, 0);
  await applyIncomingCrossOwnerDelivery(offer, HAUS_GERAET);
  // Auf das EINTREFFEN der Antwort warten, nicht auf eine Frist — dass sie schon
  // auf das blosse Angebot faellt, vor jedem Stueck, ist die eine Haelfte.
  expect('auf das blosse Angebot kommt schon eine Antwort',
    await warteAufAntworten(HAUS_GERAET, 1) >= 1, true);

  eigeneWolke(true);   // ab jetzt WUERDE eine Ablage gelingen
  store.set('aregoland_cloud_index_files', '[]');
  for (const c of chunks) await applyIncomingCrossOwnerDelivery(c, HAUS_GERAET);
  expect('… und die Absage kommt SOFORT, die Datei reist erst gar nicht',
    dateienImIndex().length, 0);
}

{
  // b) MIT eigener Wolke, Chunks in VERDREHTER Reihenfolge.
  eigeneWolke(true);
  store.set('aregoland_cloud_index_files', '[]');
  store.set('aregoland_cross_owner_received', '[]');
  const { offer, chunks } = await angebotFuerMich('d-mit', 'GEHEIMER BEFUND');
  const vorherigeAntworten = antwortenAn(HAUS_GERAET);
  await applyIncomingCrossOwnerDelivery(offer, HAUS_GERAET);
  // Das letzte Stück zuerst — diese Reihenfolge steuert im Netz niemand.
  await applyIncomingCrossOwnerDelivery(chunks[1], HAUS_GERAET);
  expect('nach dem letzten Stueck allein ist noch nichts abgelegt', dateienImIndex().length, 0);
  await applyIncomingCrossOwnerDelivery(chunks[0], HAUS_GERAET);
  // Auf die Bestaetigung des Moduls warten statt auf eine Frist — sie geht erst
  // raus, wenn die Datei abgelegt UND vermerkt ist (`markReceived` vor `ack`).
  // Zusage aufs Angebot + Bestaetigung = zwei Meldungen an dieses Ziel.
  await warteAufAntworten(HAUS_GERAET, vorherigeAntworten + 2);

  const dateien = dateienImIndex();
  expect('mit eigener Wolke landet genau eine Datei im Index', dateien.length, 1);
  expect('… mit entschlüsseltem Namen', dateien[0]?.name, 'befund.pdf');
  expect('… mit dem Herkunfts-Haus als Marker', dateien[0]?.sourceSpaceId, SPACE);
  expect('… mit der Herkunfts-Datei-Id', dateien[0]?.sourceSpaceFileId, 'xown-1');
  expect('… und dem Herkunfts-Haus-Namen im Klartext', dateien[0]?.sourceSpaceName, 'Praxis');

  // c) Idempotenz: dasselbe Angebot ein zweites Mal.
  const vorWiederholung = antwortenAn(HAUS_GERAET);
  await applyIncomingCrossOwnerDelivery(offer, HAUS_GERAET);
  for (const c of chunks) await applyIncomingCrossOwnerDelivery(c, HAUS_GERAET);
  // Die erneute Bestaetigung ist der Zaun: sie geht auf DEMSELBEN serialisierten
  // Weg raus. Wuerde die Wiederholung doch noch einmal ablegen, waere das vor
  // ihr passiert — `applyIncomingCrossOwnerDelivery` wartet auf `finalizeReceive`.
  await warteAufAntworten(HAUS_GERAET, vorWiederholung + 1);
  expect('dieselbe Zustellung ein zweites Mal legt NICHT doppelt ab',
    dateienImIndex().length, 1);
}

// ── 2d) Offline: keine Antwort → der Auftrag geht nicht verloren ────────────
// Laeuft zuletzt, weil er den echten Angebots-Timeout (8 s) auswartet.
{
  store.set('aregoland_cross_owner_outbox', '[]');
  const { ergebnis } = await sendeUndAntworte(null);
  expect('offline: das Ergebnis sagt queued_offline', ergebnis, 'queued_offline');
  const danach = listCrossOwnerOutbox();
  expect('offline: der Auftrag bleibt liegen', danach.length, 1);
  expect('offline: und bleibt pending', danach[0]?.status, 'pending');
}

console.log(failed ? '\nFEHLGESCHLAGEN' : '\nAlle Prüfungen bestanden.');
process.exit(failed ? 1 : 0);
