// Aufgabe 664 — Smoke-Test für die fail-closed E2E-Strenge des Haus-/Raum-Chats.
//
// Verifiziert die Wire-Form-Logik aus `src/app/lib/space-chats.ts`:
//   1) encryptSpaceChatMessage wirft SenderKeyMissingError ohne eigenen
//      Sender-Key (fail-closed — kein Klartext-Rückfall mehr).
//   2) Mit eigenem Key: Wire-Form trägt NUR Transport-Metadaten — text,
//      authorName, type, fileData/fileName/fileMime, mentions, die
//      related-task-Felder und der lokale Medien-Verweis mediaId sind weg.
//      Geprüft wird zusätzlich per ALLOWLIST über `Object.keys` — die
//      Einzel-Checks daneben sind blind für jedes NEUE Feld, und genau so ist
//      `mediaId` durchgerutscht.
//   3) Empfänger mit dem Sender-Key des Autors entschlüsselt die Wire-Form
//      und bekommt alle Felder (inkl. authorName/type) zurück.
//   4) Ohne Key des Autors: `missing_key` (Aufrufer puffert statt verwirft).
//   5) Manipulierter Ciphertext: `failed` (GCM-Auth).
//   6) encryptSpaceChatMessageWithKey (Backfill-Pfad: Re-Encrypt mit dem Key
//      des Original-Autors) ist mit dem Empfangs-Pfad kompatibel.
//   7) Warte-Puffer (addPendingDecrypt/loadPendingDecrypt/removePendingDecrypt)
//      dedupliziert per id und räumt sauber auf.
//   8) Eigen-Key-Fallback: eigene Backfill-Nachricht über den eigenen Key.
//   9) Fremder Autor ohne passenden Key bleibt `missing_key`, nicht `failed`.
//  10) acceptIncomingWire nimmt beim EMPFANG nur die Wire-Felder an — jedes
//      Fremdfeld fällt weg, geprüft per Allowlist über `Object.keys` wie auf
//      der Sende-Seite. Ohne sie überlebt jedes beliebige Feld bis in den
//      localStorage.
//  11) acceptIncomingWire verwirft Übergrößen, die durch die Allowlist glatt
//      durchlaufen (5-MB-`authorName`/`text`/`sig`), lässt aber jede legitime
//      Datei-Nachricht durch — deren Bytes reisen im versiegelten Block und
//      landen nie im Verlauf.
//  12) fitsStoredBudget fängt dieselbe Bombe nach dem Entschlüsseln ab
//      (5-MB-`text` im Ciphertext — braucht den Autor-Key, landet aber genauso
//      im Verlauf).
//  14) Backfill einer MEDIEN-Nachricht aus der GESPEICHERTEN Form: die Bytes
//      müssen vor dem Neu-Versiegeln zurück in die Nachricht, sonst bricht die
//      Signatur und der Empfänger verwirft sie. Mit echter ECDSA-Signatur und
//      echtem Speicher-Weg — die Checks 6/8 oben versiegeln eine Nachricht, die
//      ihre Bytes noch inline trägt, und treffen den Fehler darum nicht.
//  14b) 830: Kanal-Bindung. Der Backfill schlägt den Key über den Verlaufs-Kanal
//      (Parameter channelId) nach, Wire + Empfänger über msg.channelId. Weicht
//      die channelId einer Nachricht vom Verlaufs-Kanal ab, wird sie fail-closed
//      ausgelassen (nie mit falschem Key versiegelt); der passende Fall geht durch.
//  15) 829: admitToPendingDecrypt — die Zugangs-Prüfung VOR dem Parken. Nur ein
//      schreibberechtigtes Mitglied darf in den Puffer; ein Nicht-Mitglied,
//      Nur-Lese-Gast oder gefälschter Absender (Public-Key hasht nicht zur
//      authorId) fällt raus, bevor irgendetwas gepuffert wird.
//  16) 829: Byte-Budget über ALLE Kanäle. Läuft es über, fliegen die ältesten
//      Puffer-Einträge (kanalübergreifend) — der echte Verlauf bleibt unberührt.
//  17) 829: Verfall — ein Eintrag, dessen Key nach Tagen nicht kam, fliegt im
//      Aufräum-Lauf (purgeExpiredPendingDecrypt) raus.
//
// Läuft als:  npx tsx tests/space-chat-e2e-strict.smoke.mjs

// ── Browser-Shims vor dem Modul-Import ──────────────────────────────────────
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); },
  key: (i) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
};
// space-chats zieht transitiv Module, die beim Laden window.location lesen
// (push-wakeup) — Minimal-Shim genügt, es wird nichts davon aufgerufen.
globalThis.window = {
  location: { protocol: 'https:', host: 'localhost' },
  addEventListener: () => {},
  removeEventListener: () => {},
  dispatchEvent: () => true,
};

// Eigenbau-IndexedDB, nur was `chat-media.ts` hier nutzt (put/get/delete). Ohne
// ihn läuft `externalizeMedia` in seinen eigenen Rückfall („Ablegen gescheitert
// → Bytes bleiben inline") und der Speicher-Weg unten wäre eine Attrappe: die
// gespeicherte Form trüge ihre Bytes noch, und genau daran hängt der Fehler,
// den Check 14 sucht.
const mediaRows = new Map();
const idbStore = {
  put: (v) => { mediaRows.set(v.id, v); return {}; },
  get: (k) => { const r = {}; queueMicrotask(() => { r.result = mediaRows.get(k); r.onsuccess?.(); }); return r; },
  getKey: (k) => { const r = {}; queueMicrotask(() => { r.result = mediaRows.has(k) ? k : undefined; r.onsuccess?.(); }); return r; },
  delete: (k) => { mediaRows.delete(k); return {}; },
  indexNames: { contains: () => true },
  createIndex: () => {},
  index: () => ({ openKeyCursor: () => ({}) }),
};
globalThis.indexedDB = {
  open: () => {
    const req = {};
    queueMicrotask(() => {
      req.result = {
        objectStoreNames: { contains: () => false },
        createObjectStore: () => idbStore,
        transaction: () => {
          const tx = { objectStore: () => idbStore };
          queueMicrotask(() => tx.oncomplete?.());
          return tx;
        },
        onversionchange: null,
      };
      req.onupgradeneeded?.();
      req.onsuccess?.();
    });
    return req;
  },
};
globalThis.IDBKeyRange = { bound: (lower, upper) => ({ lower, upper }) };

const { saveOwnSenderKey, saveReceivedSenderKey } = await import('../src/app/lib/sender-keys.ts');
const {
  saveSpaceChatMessage,
  loadSpaceChatMessages,
  encryptSpaceChatMessage,
  encryptSpaceChatMessageWithKey,
  decryptSpaceChatMessage,
  SenderKeyMissingError,
  addPendingDecrypt,
  loadPendingDecrypt,
  removePendingDecrypt,
  acceptIncomingWire,
  fitsStoredBudget,
  signSpaceChatMessage,
  verifySpaceChatMessage,
  buildBackfillWire,
  admitToPendingDecrypt,
  purgeExpiredPendingDecrypt,
} = await import('../src/app/lib/space-chats.ts');
const { generateSenderKeyBase64, deriveDeviceIdFromJwk } = await import('../src/app/auth/crypto.ts');
const { inlineMediaForWire, deleteChatMedia } = await import('../src/app/lib/chat-media.ts');

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

const CHANNEL = 'chan-1';
const AUTHOR = 'device-alice';
const msg = {
  id: 'm1',
  channelId: CHANNEL,
  authorId: AUTHOR,
  authorName: 'Alice Beispiel',
  text: 'geheimer Text',
  timestamp: '2026-07-03T12:00:00.000Z',
  type: 'image',
  fileData: 'data:image/png;base64,AAAA',
  fileName: 'foto.png',
  fileMime: 'image/png',
  mentions: ['device-bob'],
  relatedTaskId: 'task-9',
  relatedTaskTitle: 'Einkauf',
  // Der lokale Medien-Verweis. Steht hier bewusst mit drin: der Backfill
  // versiegelt die GESPEICHERTE Form neu (loadSpaceChatMessages → nach dem
  // Auslagern), und genau die trägt ihn — der Live-Sendepfad baut die
  // Wire-Form davor, dort gibt es ihn noch nicht.
  mediaId: 'cm-nur-lokal',
};

// 1) fail-closed ohne eigenen Key
let threw = null;
try { await encryptSpaceChatMessage(msg); } catch (e) { threw = e; }
ok(threw instanceof SenderKeyMissingError, 'ohne eigenen Sender-Key wirft encrypt SenderKeyMissingError (kein Klartext-Rückfall)');

// 2) Wire-Form versiegelt alles Inhaltliche
const key = generateSenderKeyBase64();
saveOwnSenderKey({ channelId: CHANNEL, keyBase64: key, generatedAt: '2026-07-03T11:00:00.000Z' });
const wire = await encryptSpaceChatMessage(msg);
ok(!!wire.enc && wire.enc.algo === 'aes-gcm-v1', 'Wire-Form trägt enc (AES-GCM)');
ok(wire.text === '', 'text ist im Wire geleert');
ok(wire.authorName === '', 'authorName (Klarname) ist im Wire geleert');
ok(wire.type === undefined, 'type ist im Wire entfernt');
ok(wire.fileData === undefined && wire.fileName === undefined && wire.fileMime === undefined, 'Datei-Felder sind im Wire entfernt');
ok(wire.mentions === undefined && wire.relatedTaskId === undefined && wire.relatedTaskTitle === undefined, 'mentions/related-task sind im Wire entfernt');
ok(wire.mediaId === undefined, 'mediaId (lokaler Medien-Verweis) ist im Wire entfernt');
ok(wire.id === msg.id && wire.channelId === CHANNEL && wire.authorId === AUTHOR && wire.timestamp === msg.timestamp, 'Transport-Metadaten (id/channelId/authorId/timestamp) bleiben');
ok(!JSON.stringify(wire).includes('geheimer Text') && !JSON.stringify(wire).includes('Alice Beispiel'), 'weder Text noch Klarname stehen im Wire-JSON');
ok(!JSON.stringify(wire).includes('cm-nur-lokal'), 'der lokale Medien-Verweis steht nirgends im Wire-JSON');

// Allowlist statt Deny-List. Die Einzel-Checks oben nennen jedes Feld beim
// Namen und sind damit blind für das NÄCHSTE, das dazukommt — so ist `mediaId`
// überhaupt erst in den Klartext-Rahmen geraten. Hier fällt jedes unbekannte
// Feld auf, ohne dass jemand daran denken muss.
const WIRE_ALLOWED = new Set([
  'id', 'channelId', 'authorId', 'timestamp', // Transport
  'text', 'authorName',                        // bleiben, aber geleert
  'sig', 'senderPublicKeyJwk',                 // Authentizität (kein Geheimnis)
  'enc', 'mls',                                // Ciphertext
]);
const unexpected = Object.keys(wire).filter((k) => !WIRE_ALLOWED.has(k));
ok(unexpected.length === 0, `Wire-Form trägt NUR erlaubte Felder (unerwartet: ${unexpected.join(', ') || '—'})`);

// 4) ohne Key des Autors: missing_key — eigener Kanal ohne jeden lokalen Key
// (im Test teilen sich Sender und Empfänger denselben localStorage; auf
// `chan-1` läge sonst der Sender-Key und der Eigen-Key-Fallback griffe)
const RECV_CHANNEL = 'chan-recv';
const recvWire = await encryptSpaceChatMessageWithKey({ ...msg, id: 'm-recv', channelId: RECV_CHANNEL }, generateSenderKeyBase64());
const noKey = await decryptSpaceChatMessage(recvWire);
ok(noKey.result === 'missing_key', 'Empfänger ohne Autor-Key meldet missing_key (→ Warte-Puffer)');

// 3) mit Key des Autors: Roundtrip
saveReceivedSenderKey({ senderDeviceId: AUTHOR, channelId: CHANNEL, keyBase64: key, receivedAt: '2026-07-03T11:30:00.000Z' });
const { msg: decoded, result } = await decryptSpaceChatMessage(wire);
ok(result === 'decrypted', 'Empfänger mit Autor-Key entschlüsselt');
ok(decoded.text === msg.text, 'text wiederhergestellt');
ok(decoded.authorName === msg.authorName, 'authorName wiederhergestellt');
ok(decoded.type === 'image' && decoded.fileName === 'foto.png', 'type + Datei-Felder wiederhergestellt');
ok(JSON.stringify(decoded.mentions) === JSON.stringify(msg.mentions) && decoded.relatedTaskId === 'task-9', 'mentions/related-task wiederhergestellt');
ok(decoded.enc === undefined, 'enc-Feld nach Entschlüsselung entfernt');
ok(decoded.mediaId === undefined, 'die entschlüsselte Form trägt keine mediaId — genau die geht in saveSpaceChatMessage, und externalizeMedia vergibt dort eine frische, HIER gültige Id');

// 5) Tampering → failed
const tampered = { ...wire, enc: { ...wire.enc, ct: wire.enc.ct.slice(0, -4) + (wire.enc.ct.endsWith('AAAA') ? 'BBBB' : 'AAAA') } };
const bad = await decryptSpaceChatMessage(tampered);
ok(bad.result === 'failed', 'manipulierter Ciphertext fällt GCM-Auth durch (failed)');

// 6) Backfill-Pfad: Re-Encrypt mit dem Key des Original-Autors
const backfillWire = await encryptSpaceChatMessageWithKey({ ...msg, id: 'm2' }, key);
const backfillDecoded = await decryptSpaceChatMessage(backfillWire);
ok(backfillDecoded.result === 'decrypted' && backfillDecoded.msg.text === msg.text && backfillDecoded.msg.authorName === msg.authorName, 'Backfill-Re-Encrypt mit Autor-Key ist empfangs-kompatibel');

// 7) Warte-Puffer
addPendingDecrypt(CHANNEL, wire);
addPendingDecrypt(CHANNEL, wire); // Duplikat per id
ok(loadPendingDecrypt(CHANNEL).length === 1, 'Warte-Puffer dedupliziert per Nachricht-id');
addPendingDecrypt(CHANNEL, { ...wire, id: 'm3' });
ok(removePendingDecrypt(CHANNEL, ['m1']) === 1, 'removePendingDecrypt liefert 1 beim echten Entfernen (Claim-Token)');
ok(removePendingDecrypt(CHANNEL, ['m1']) === 0, 'zweites Entfernen derselben id liefert 0 (überlappender Lauf verarbeitet nicht doppelt)');
const rest = loadPendingDecrypt(CHANNEL);
ok(rest.length === 1 && rest[0].id === 'm3', 'removePendingDecrypt entfernt gezielt');
removePendingDecrypt(CHANNEL, ['m3']);
ok(loadPendingDecrypt(CHANNEL).length === 0, 'Warte-Puffer leer nach Aufräumen');

// 8) Eigen-Key-Fallback: eigene Nachricht aus dem Backfill (Empfänger = Autor,
// kein received-Key unter der eigenen id, aber eigener Channel-Key vorhanden)
const OWN_CHANNEL = 'chan-own';
const ownKey = generateSenderKeyBase64();
saveOwnSenderKey({ channelId: OWN_CHANNEL, keyBase64: ownKey, generatedAt: '2026-07-03T11:00:00.000Z' });
const ownWire = await encryptSpaceChatMessageWithKey({ ...msg, id: 'm-own', channelId: OWN_CHANNEL, authorId: 'device-me' }, ownKey);
const ownBack = await decryptSpaceChatMessage(ownWire);
ok(ownBack.result === 'decrypted' && ownBack.msg.text === msg.text, 'eigene Backfill-Nachricht entschlüsselt über den eigenen Sender-Key (kein received-Key nötig)');

// 9) Fremder Autor ohne received-Key + eigener Key passt nicht → missing_key
// (NICHT failed — der Warte-Puffer muss die Nachricht weiter halten)
const foreignWire = await encryptSpaceChatMessageWithKey({ ...msg, id: 'm-foreign', channelId: OWN_CHANNEL, authorId: 'device-stranger' }, generateSenderKeyBase64());
const foreign = await decryptSpaceChatMessage(foreignWire);
ok(foreign.result === 'missing_key', 'fremde Nachricht ohne passenden Key bleibt missing_key trotz Eigen-Key-Versuch');

// 10) Empfangs-Seite: die Allowlist auf der Wire-Hülle
// Der Sender-Fix allein genügt nicht. Die Wire-Hülle ist NICHT signatur-gedeckt:
// `canonicalContent` deckt nur die bekannten Inhalts-Felder, ein unbekanntes
// Feld ändert den contentHash also nicht — und die Schreibrecht-Prüfung greift
// auf den ORIGINAL-`authorId`, nicht auf den Weiterleiter. Ein Nur-Lese-Gast
// kann damit an eine FREMDE, gültig signierte Nachricht ein beliebiges Feld
// hängen und sie per Gossip weiterfluten; ohne Allowlist überlebt es bis in
// `saveSpaceChatMessage` und damit in den localStorage.
const hostile = {
  ...wire,
  junk: 'x'.repeat(1024),                  // frei erfundenes Feld
  mediaId: 'cm-untergeschoben',            // lokaler Medien-Verweis von draußen
  fileData: 'data:image/png;base64,BBBB',  // Klartext-Bytes am Ciphertext vorbei
};
const accepted = acceptIncomingWire(hostile, CHANNEL);
ok(accepted !== null, 'eine normale Nachricht mit Fremdfeldern wird angenommen — nur die Felder fallen weg');
ok(accepted.junk === undefined, 'frei erfundenes Fremdfeld wird beim Empfang verworfen');
ok(accepted.mediaId === undefined, 'untergeschobene mediaId wird beim Empfang verworfen (externalizeMedia stiege sonst aus und die Bytes blieben im localStorage)');
ok(accepted.fileData === undefined, 'Klartext-Bytes am Ciphertext vorbei werden beim Empfang verworfen');
ok(accepted.id === wire.id && accepted.channelId === CHANNEL && accepted.authorId === AUTHOR && !!accepted.enc, 'Transport-Felder und Ciphertext bleiben unberührt');

// Allowlist über Object.keys — dieselbe unabhängige Liste wie auf der
// Sende-Seite. Die Einzel-Checks daneben nennen jedes Feld beim Namen und sind
// blind für das NÄCHSTE, an das niemand denkt.
const unexpectedIn = Object.keys(accepted).filter((k) => !WIRE_ALLOWED.has(k));
ok(unexpectedIn.length === 0, `Empfangs-Form trägt NUR erlaubte Felder (unerwartet: ${unexpectedIn.join(', ') || '—'})`);

// Der Normalfall darf dabei nicht brechen: durch die Allowlist gegangen, immer
// noch entschlüsselbar — samt der Bytes, die im Ciphertext stecken.
const afterAllowlist = await decryptSpaceChatMessage(accepted);
ok(afterAllowlist.result === 'decrypted' && afterAllowlist.msg.text === msg.text && afterAllowlist.msg.fileData === msg.fileData, 'durch die Allowlist gegangene Nachricht entschlüsselt normal weiter (Bytes kommen aus dem Ciphertext, nicht aus dem untergeschobenen fileData)');

// 11) Größen-Grenze. Die Allowlist fängt nur UNBEKANNTE Felder — ein 5-MB-
// `authorName` ist ein bekanntes Feld und läuft glatt durch. Er ist zudem nicht
// signatur-gedeckt (`canonicalContent` kennt ihn nicht), ein Peer kann ihn an
// einer fremden Nachricht also frei setzen. Dieselbe Quota-Bombe, nur mit
// erlaubtem Feldnamen.
const FIVE_MB = 'x'.repeat(5 * 1024 * 1024);
ok(acceptIncomingWire({ ...wire, authorName: FIVE_MB }, CHANNEL) === null, '5-MB-authorName wird verworfen (bekanntes Feld, nicht signatur-gedeckt)');
ok(acceptIncomingWire({ ...wire, text: FIVE_MB }, CHANNEL) === null, '5-MB-text wird verworfen');
ok(acceptIncomingWire({ ...wire, sig: FIVE_MB }, CHANNEL) === null, '5-MB-sig wird verworfen');
ok(acceptIncomingWire({ ...wire, id: FIVE_MB }, CHANNEL) === null, '5-MB-id wird verworfen');
// Auch NEBEN dem Ciphertext: in `enc` ist von draußen jedes Feld frei setzbar.
// Ungezählt bleibt nur der versiegelte Block selbst, nicht das Objekt drumherum.
ok(acceptIncomingWire({ ...wire, enc: { ...wire.enc, iv: FIVE_MB } }, CHANNEL) === null, '5-MB-iv neben dem Ciphertext wird verworfen');

// Der entscheidende Gegen-Check: eine legitime Datei-Nachricht MUSS durchpassen,
// und zwar unabhängig von der Dateigröße. Ihre Bytes reisen im versiegelten
// Block und landen nie im Verlauf — `saveSpaceChatMessage` lagert sie über
// externalizeMedia in den Medien-Speicher aus. Darum zählt die Grenze sie nicht.
ok(acceptIncomingWire({ ...wire, enc: { ...wire.enc, ct: 'A'.repeat(8 * 1024 * 1024) } }, CHANNEL) !== null, 'legitime Datei-Nachricht mit 8-MB-Ciphertext geht durch (Bytes zählen nicht gegen das Verlaufs-Budget)');
// Über der Decke ist trotzdem Schluss: der Sendepfad erzeugt max ~89 MB (50-MB-
// Warnschwelle × ~16/9 durch Data-URL + Base64 des Ciphertexts), und der Relay
// reicht nichts über seine 100-MiB-Frame-Decke durch — auf ihn verlassen wir uns
// aber nicht, er ist ein blinder Bote.
ok(acceptIncomingWire({ ...wire, enc: { ...wire.enc, ct: 'A'.repeat(91 * 1024 * 1024) } }, CHANNEL) === null, 'Ciphertext über der 90-MB-Decke wird verworfen');

// 12) Nach dem Entschlüsseln. Die Grenze an der Eingangstür misst nur die Hülle
// — was IM Ciphertext steckt, sieht sie nicht. Ein 5-MB-`text` braucht zwar den
// Sender-Key des Autors (ein echtes Mitglied mit Schreibrecht, keinen beliebigen
// Weiterleiter), landet aber genauso im Verlauf: externalizeMedia lagert nur
// `fileData` aus, nie den Text.
const fatWire = await encryptSpaceChatMessageWithKey({ ...msg, id: 'm-fat', text: FIVE_MB }, key);
ok(acceptIncomingWire(fatWire, CHANNEL) !== null, 'die Hülle einer Nachricht mit 5-MB-Text im Ciphertext ist unauffällig — die Eingangstür kann sie nicht sehen');
const fatDecoded = await decryptSpaceChatMessage(fatWire);
ok(fatDecoded.result === 'decrypted', '… sie entschlüsselt normal');
ok(fitsStoredBudget(fatDecoded.msg) === false, '… und fällt nach dem Entschlüsseln durch die Verlaufs-Grenze');
// Gegen-Check: die Bytes einer echten Datei zählen auch hier nicht mit.
ok(fitsStoredBudget({ ...decoded, fileData: 'data:image/png;base64,' + 'A'.repeat(8 * 1024 * 1024) }) === true, 'eine entschlüsselte Nachricht mit 8-MB-Bytes passt — fileData wandert in den Medien-Speicher und zählt nicht gegen den Verlauf');

// 13) Der Beweis am Ziel. Die Checks oben prüfen die RÜCKGABE der Eingangstür;
// dieser prüft, was am Ende wirklich im localStorage steht — den ganzen Weg:
// Tür → entschlüsseln → saveSpaceChatMessage. Genau dort endete der Angriff
// vorher: das Fremdfeld überlebte bis in den Verlauf des Opfers.
const STORE_CHANNEL = 'chan-store';
const storeKey = generateSenderKeyBase64();
saveOwnSenderKey({ channelId: STORE_CHANNEL, keyBase64: storeKey, generatedAt: '2026-07-03T11:00:00.000Z' });
saveReceivedSenderKey({ senderDeviceId: AUTHOR, channelId: STORE_CHANNEL, keyBase64: storeKey, receivedAt: '2026-07-03T11:30:00.000Z' });
const storeWire = await encryptSpaceChatMessageWithKey({ ...msg, id: 'm-store', channelId: STORE_CHANNEL }, storeKey);
// So flutet der Angreifer: fremde, gültig signierte Nachricht + eigenes Feld.
const atDoor = acceptIncomingWire({ ...storeWire, junk: 'FREMDFELD-MARKER', mediaId: 'cm-untergeschoben' }, STORE_CHANNEL);
const { msg: hydrated } = await decryptSpaceChatMessage(atDoor);
await saveSpaceChatMessage(STORE_CHANNEL, hydrated);
const storedJson = JSON.stringify(loadSpaceChatMessages(STORE_CHANNEL));
ok(!storedJson.includes('FREMDFELD-MARKER'), 'das Fremdfeld kommt NICHT im Speicher an — geprüft am echten localStorage, nicht an der Rückgabe der Tür');
ok(!storedJson.includes('cm-untergeschoben'), 'die untergeschobene mediaId kommt NICHT im Speicher an');
const storedMsgs = loadSpaceChatMessages(STORE_CHANNEL);
ok(storedMsgs.length === 1 && storedMsgs[0].text === msg.text && storedMsgs[0].authorName === msg.authorName, '… und die Nachricht selbst steht ganz normal im Verlauf');

// 14) Backfill einer MEDIEN-Nachricht aus der GESPEICHERTEN Form.
//
// Der Backfill baut nicht aus der Nachricht, wie sie gesendet wurde, sondern aus
// der, wie sie im Verlauf liegt — und die trägt ihre Bytes nicht mehr:
// `externalizeMedia` hat sie beim Speichern ausgelagert, geblieben ist `mediaId`.
// Ihre Signatur deckt `fileData` aber weiterhin, `canonicalContent` hasht die
// Bytes mit.
//
// Wer sie also ohne die Bytes neu versiegelt, schickt etwas raus, das der
// Empfänger sauber entschlüsselt, dessen contentHash er aber über `""` rechnet:
// Signatur `invalid` → verworfen. Kein Fehler, keine Meldung, das Bild kommt
// einfach nie an. Reiner Text ist nicht betroffen (`fileData ?? ""` trifft auf
// beiden Seiten denselben Wert) — nur Medien, und ein stiller Verwurf sieht aus
// wie „war halt nichts da".
//
// Die Checks 6/8 oben treffen das nicht: sie versiegeln `msg`, und der trägt
// seine Bytes noch inline. Darum läuft hier alles echt — echtes ECDSA-Paar,
// echter Speicher-Weg (saveSpaceChatMessage → externalizeMedia), echter
// Backfill-Pfad.
const MEDIA_CHANNEL = 'chan-media';
const mediaKey = generateSenderKeyBase64();
const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const privateKeyJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
const publicKeyJwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
const MEDIA_AUTHOR = await deriveDeviceIdFromJwk(publicKeyJwk);
saveOwnSenderKey({ channelId: MEDIA_CHANNEL, keyBase64: mediaKey, generatedAt: '2026-07-03T11:00:00.000Z' });
saveReceivedSenderKey({ senderDeviceId: MEDIA_AUTHOR, channelId: MEDIA_CHANNEL, keyBase64: mediaKey, receivedAt: '2026-07-03T11:30:00.000Z' });

// So verlässt sie den Sendepfad: Bytes inline als DataURL (`readAsDataURL`).
const photoBytes = 'data:image/png;base64,' + 'A'.repeat(512);
const photo = {
  id: 'm-photo', channelId: MEDIA_CHANNEL, authorId: MEDIA_AUTHOR, authorName: 'Alice Beispiel',
  text: '', timestamp: '2026-07-03T12:00:00.000Z',
  type: 'image', fileData: photoBytes, fileName: 'foto.png', fileMime: 'image/png',
};
const signedPhoto = await signSpaceChatMessage(photo, { keyType: 'jwk', privateKeyJwk }, publicKeyJwk);
ok(await verifySpaceChatMessage(signedPhoto) === 'valid', 'die frisch signierte Medien-Nachricht ist gültig');

// Der echte Speicher-Weg — danach liegt sie im Verlauf, ohne ihre Bytes.
await saveSpaceChatMessage(MEDIA_CHANNEL, signedPhoto);
const storedPhoto = loadSpaceChatMessages(MEDIA_CHANNEL)[0];
ok(storedPhoto.fileData === undefined && !!storedPhoto.mediaId, 'die gespeicherte Form trägt nur noch mediaId — die Bytes liegen im Medien-Speicher');
ok(!!storedPhoto.sig, '… ihre Signatur liegt weiter dabei, und die deckt fileData mit');

// Negativ-Kontrolle: genau das, was der Backfill ohne das Zurückholen täte. Sie
// hält den Fehler-MECHANISMUS fest — dass ohne die Bytes wirklich die Signatur
// bricht und nicht bloß das Bild fehlt. (Was das Zurückholen im Backfill
// absichert, ist der `buildBackfillWire`-Check weiter unten: fällt der Aufruf
// dort heraus, fällt er.)
const naiveWire = await encryptSpaceChatMessageWithKey(storedPhoto, mediaKey);
const naive = await decryptSpaceChatMessage(naiveWire);
ok(naive.result === 'decrypted', 'die gespeicherte Form OHNE Bytes zu versiegeln entschlüsselt zwar sauber …');
ok(naive.msg.fileData === undefined, '… kommt aber ohne Bytes an …');
ok(await verifySpaceChatMessage(naive.msg) === 'invalid', '… und fällt durch die Signatur — genau so verschwanden nachgelieferte Bilder');

// Das Zurückholen für sich: genau die Bytes, die signiert wurden.
const restored = await inlineMediaForWire(storedPhoto);
ok(restored !== null && restored.fileData === photoBytes, 'inlineMediaForWire holt genau die Bytes zurück, die signiert wurden');
ok(restored.mediaId === undefined, '… und nimmt den lokalen Verweis wieder heraus (die signierte Form kannte ihn nicht)');

// Und jetzt der ECHTE Backfill-Pfad — dieselbe Funktion, die der Bildschirm
// ruft. Sie hier zu prüfen (statt ihre Teile einzeln) ist der Punkt: die
// Verschlüsselung war nie kaputt, sie wurde falsch gefüttert. Ein Test, der nur
// inlineMediaForWire prüft, liefe weiter grün, wenn der Backfill den Aufruf
// wieder verlöre.
const goodWire = await buildBackfillWire({ msg: storedPhoto, channelId: MEDIA_CHANNEL, ownDeviceId: 'device-jemand-anderes' });
ok(!JSON.stringify(goodWire).includes(storedPhoto.mediaId), 'der lokale Medien-Verweis steht auch im Backfill-Wire nirgends');
ok(Object.keys(goodWire).filter((k) => !WIRE_ALLOWED.has(k)).length === 0, '… und die Backfill-Wire-Form trägt NUR erlaubte Felder');

// Und zwar in der Reihenfolge, in der der Empfänger wirklich arbeitet
// (`processIncomingMsg`): erst die Eingangstür, dann entschlüsseln, dann die
// Signatur. Die Tür ist der Punkt, an dem eine zu große oder falsch geformte
// Nachricht rausfliegt — die nachgelieferte muss durch sie hindurch.
const atDoorBackfill = acceptIncomingWire(goodWire, MEDIA_CHANNEL);
ok(atDoorBackfill !== null, 'die nachgelieferte Medien-Nachricht kommt durch die Eingangstür');
const good = await decryptSpaceChatMessage(atDoorBackfill);
ok(good.result === 'decrypted', '… entschlüsselt');
ok(good.msg.fileData === photoBytes, '… die Bytes kommen beim Empfänger an');
ok(await verifySpaceChatMessage(good.msg) === 'valid', '… und ihre Signatur hält: sie wird NICHT mehr verworfen');

// Fail-closed: ohne Key des Original-Autors wird ausgelassen, nie Klartext.
const noKeyBackfill = await buildBackfillWire({ msg: { ...storedPhoto, authorId: 'device-unbekannt' }, channelId: MEDIA_CHANNEL, ownDeviceId: 'device-jemand-anderes' });
ok(noKeyBackfill === null, 'ohne Sender-Key des Original-Autors liefert der Backfill null (fail-closed, kein Klartext)');

// Sind die Bytes weg (Aufräum-Lauf), darf gar nichts raus: mit falschem Hash zu
// senden hieße, dem Empfänger sicheren Müll zu schicken.
await deleteChatMedia([storedPhoto.mediaId]);
ok(await inlineMediaForWire(storedPhoto) === null, 'sind die Bytes weg, liefert inlineMediaForWire null …');
ok(await buildBackfillWire({ msg: storedPhoto, channelId: MEDIA_CHANNEL, ownDeviceId: 'device-jemand-anderes' }) === null, '… und der Backfill lässt die Nachricht aus, statt sie mit gebrochenem Hash zu schicken');

// Reiner Text geht unverändert durch — er hatte nie Bytes. Gleiche Referenz
// zurück heißt zugleich: kein Griff in den Medien-Speicher.
const textOnly = { id: 'm-text', channelId: MEDIA_CHANNEL, authorId: MEDIA_AUTHOR, text: 'nur Text', timestamp: '2026-07-03T12:01:00.000Z' };
ok(await inlineMediaForWire(textOnly) === textOnly, 'eine Text-Nachricht reicht inlineMediaForWire unverändert durch');
const textWire = await buildBackfillWire({ msg: textOnly, channelId: MEDIA_CHANNEL, ownDeviceId: 'device-jemand-anderes' });
ok((await decryptSpaceChatMessage(textWire)).msg.text === 'nur Text', '… und wird vom Backfill ganz normal nachgeliefert');

// ── 14b) 830: Kanal-Bindung im Backfill ─────────────────────────────────────
// Der Key-Lookup nutzt den VERLAUFS-Kanal (Parameter channelId), Wire und
// Empfänger dagegen msg.channelId (decryptSpaceChatMessage schlägt den Key über
// msg.channelId nach). Beide MÜSSEN gleich sein — jede regulär gespeicherte
// Nachricht trägt die channelId ihres Verlaufs (Sende- wie Empfangspfad setzen
// sie so; der WS-Raum ist je Kanal getrennt). Weicht eine ab (untergeschobener/
// replayter Fremd-Kanal-Eintrag), würde mit dem falschen Key versiegelt und der
// Empfänger verwürfe sie still — darum lässt der Backfill sie fail-closed aus.
const boundWire = await buildBackfillWire({ msg: textOnly, channelId: MEDIA_CHANNEL, ownDeviceId: 'device-jemand-anderes' });
ok(boundWire !== null, 'Backfill mit passender channelId liefert die Wire-Form (Kontroll-Fall)');
const mismatchWire = await buildBackfillWire({ msg: { ...textOnly, channelId: 'chan-fremd' }, channelId: MEDIA_CHANNEL, ownDeviceId: 'device-jemand-anderes' });
ok(mismatchWire === null, 'Backfill einer Nachricht, deren channelId nicht zum Verlaufs-Kanal passt, wird ausgelassen (fail-closed, nie mit falschem Key versiegelt)');

// ── 15) 829: Zugangs-Prüfung vor dem Parken ─────────────────────────────────
// Der Warte-Puffer parkt eine missing_key-Nachricht, BEVOR Signatur und
// Schreibrecht geprüft sind — ein erfundener Absender reicht heute, den ~5-MB-
// Speicher zu fluten. admitToPendingDecrypt zieht die Prüfung vor: nur Wire-
// Klartext (authorId, Public-Key) + lokale Rollen, kein Ciphertext. signedPhoto
// stammt aus Check 14 (echtes ECDSA-Paar, authorId = Hash des Public-Keys).
const WRITE_CHAN = { writeRoles: ['member', 'admin'] };
ok(await admitToPendingDecrypt(signedPhoto, ['admin'], WRITE_CHAN) === 'admit',
  'ein schreibberechtigtes Mitglied darf in den Puffer');
ok(await admitToPendingDecrypt(signedPhoto, [], WRITE_CHAN) === 'not-writer',
  'ein Nicht-Mitglied (keine Rolle) kommt NICHT in den Puffer — der billige Flut-Weg ist zu');
ok(await admitToPendingDecrypt(signedPhoto, ['guest'], WRITE_CHAN) === 'not-writer',
  'ein Nur-Lese-Gast (Rolle nicht in writeRoles) kommt NICHT in den Puffer');
ok(await admitToPendingDecrypt(signedPhoto, ['admin'], { writeRoles: [] }) === 'not-writer',
  'ohne writeRoles darf niemand in den Puffer');
// Unsigned (Bestand/WebAuthn): kein Key zu prüfen, Schreibrecht allein genügt.
ok(await admitToPendingDecrypt({ ...photo, sig: undefined, senderPublicKeyJwk: undefined }, ['admin'], WRITE_CHAN) === 'admit',
  'eine unsignierte Nachricht eines Schreibberechtigten darf in den Puffer (Backward-Compat)');
// Key-Bindung: signiert, aber authorId passt nicht zum mitgeschickten Public-Key.
ok(await admitToPendingDecrypt({ ...signedPhoto, authorId: 'device-jemand-anderes' }, ['admin'], WRITE_CHAN) === 'key-mismatch',
  'ein gefälschter Absender (Public-Key hasht nicht zur authorId) fliegt raus — self-authenticating');

// ── 16) 829: Byte-Budget über ALLE Kanäle ───────────────────────────────────
// Die alte Grenze war 200 STÜCK pro Kanal — sie multiplizierte sich mit der
// Kanal-Zahl (~30 geparkte Nachrichten füllten den Speicher). Jetzt deckelt ein
// Byte-Budget über alle Kanäle zusammen; läuft es über, fliegen die ÄLTESTEN,
// und der echte Verlauf hat immer Vorrang.
const PENDING_KEY = 'aregoland_space_chat_pending_decrypt';
const now = Date.now();
localStorage.setItem(PENDING_KEY, JSON.stringify({}));
// Ein echter Verlauf, der beim Kürzen des Puffers NIE fallen darf.
localStorage.setItem('aregoland_space_chats', JSON.stringify({ hist: [{ id: 'h1', text: 'muss bleiben' }] }));
const big = 'y'.repeat(200 * 1024); // 4 × 200 KB = 800 KB sprengen das 512-KB-Budget
const mk = (id, ch, at) => ({ id, channelId: ch, authorId: 'dev', authorName: 'X', text: big, timestamp: '2026-07-17T12:00:00.000Z', _pendingAt: at });
// Direkt bestückt mit klar gestaffeltem _pendingAt — so ist „ältester zuerst"
// deterministisch (im Loop wäre Date.now() ms-gleich).
localStorage.setItem(PENDING_KEY, JSON.stringify({
  chA: [mk('old1', 'chA', now - 5000), mk('old2', 'chA', now - 4000)],
  chB: [mk('mid1', 'chB', now - 3000), mk('young1', 'chB', now - 2000)],
}));
// Eine neue (kleine) Nachricht triggert die Budget-Durchsetzung.
addPendingDecrypt('chB', { id: 'newest', channelId: 'chB', authorId: 'dev', authorName: 'X', text: 'klein', timestamp: '2026-07-17T12:01:00.000Z' });
const afterBudget = JSON.parse(localStorage.getItem(PENDING_KEY));
const remainingIds = Object.values(afterBudget).flat().map(m => m.id);
ok(!remainingIds.includes('old1') && !remainingIds.includes('old2'),
  'Budget voll → die ältesten Puffer-Einträge (kanalübergreifend) fliegen zuerst');
ok(remainingIds.includes('young1') && remainingIds.includes('newest'),
  '… die jüngsten (inkl. der gerade eingefügten) bleiben');
ok(JSON.stringify(afterBudget).length <= 512 * 1024,
  '… die Puffer-Summe liegt unter dem Budget (= PENDING_DECRYPT_MAX_BYTES)');
ok(JSON.parse(localStorage.getItem('aregoland_space_chats')).hist[0].id === 'h1',
  '… der echte Verlauf bleibt beim Kürzen unangetastet (Vorrang vor dem Puffer)');

// Eine EINZELNE Nachricht über dem Budget (großer Ciphertext, kommt durch die
// Eingangstür weil storedChars den versiegelten Block nicht zählt) darf die
// bereits wartenden NICHT verdrängen — sonst räumte ein einziger großer
// Ciphertext den ganzen Puffer leer. Sie wird gar nicht erst gehalten.
localStorage.setItem(PENDING_KEY, JSON.stringify({}));
addPendingDecrypt('chC', { id: 'keep1', channelId: 'chC', authorId: 'dev', authorName: 'X', text: 'x'.repeat(50 * 1024), timestamp: '2026-07-17T12:00:00.000Z' });
addPendingDecrypt('chC', { id: 'keep2', channelId: 'chC', authorId: 'dev', authorName: 'X', text: 'x'.repeat(50 * 1024), timestamp: '2026-07-17T12:00:01.000Z' });
const heldHuge = addPendingDecrypt('chC', { id: 'huge', channelId: 'chC', authorId: 'dev', authorName: 'X', text: 'x'.repeat(700 * 1024), timestamp: '2026-07-17T12:00:02.000Z' });
const afterHuge = loadPendingDecrypt('chC').map(m => m.id);
ok(heldHuge === false, 'eine einzelne Nachricht über dem Budget wird gar nicht erst gehalten (Rückgabe false)');
ok(!afterHuge.includes('huge'), '… sie steht nicht im Puffer');
ok(afterHuge.includes('keep1') && afterHuge.includes('keep2'), '… und die bereits wartenden Einträge bleiben unangetastet (kein Leerräumen durch einen großen Ciphertext)');
localStorage.setItem(PENDING_KEY, JSON.stringify({}));

// ── 17) 829: Verfall im Aufräum-Lauf ────────────────────────────────────────
// Kommt der Key nach Tagen nicht, kommt er nicht mehr — der Eintrag ist Müll.
const nowV = Date.now();
localStorage.setItem(PENDING_KEY, JSON.stringify({
  chX: [
    { id: 'stale', channelId: 'chX', authorId: 'dev', text: '', timestamp: '2026-07-10T00:00:00.000Z', _pendingAt: nowV - 4 * 24 * 60 * 60 * 1000 },
    { id: 'fresh', channelId: 'chX', authorId: 'dev', text: '', timestamp: '2026-07-17T00:00:00.000Z', _pendingAt: nowV - 60 * 1000 },
  ],
}));
purgeExpiredPendingDecrypt();
const afterPurge = loadPendingDecrypt('chX').map(m => m.id);
ok(!afterPurge.includes('stale'), 'ein abgelaufener Eintrag (>3 Tage ohne Key) fliegt im Aufräum-Lauf');
ok(afterPurge.includes('fresh'), '… ein frischer Eintrag bleibt');

// ── 18) 829: Bestands-Eintrag ohne _pendingAt wird adoptiert, reist nie ──────
// Vor 829 trug der Puffer kein _pendingAt. Ein solcher Alt-Eintrag darf beim
// Aufräum-Lauf NICHT sofort als abgelaufen fallen, sondern bekommt eine frische
// Frist (ab jetzt läuft sie), damit er künftig überhaupt verfallen kann.
localStorage.setItem(PENDING_KEY, JSON.stringify({
  chY: [{ id: 'legacy', channelId: 'chY', authorId: 'dev', text: '', timestamp: '2026-07-17T00:00:00.000Z' }],
}));
purgeExpiredPendingDecrypt();
const legacyAfter = JSON.parse(localStorage.getItem(PENDING_KEY)).chY;
ok(legacyAfter?.length === 1 && legacyAfter[0].id === 'legacy', 'ein Bestands-Eintrag ohne _pendingAt bleibt im Aufräum-Lauf (nicht sofort verworfen)');
ok(typeof legacyAfter[0]._pendingAt === 'number', '… und wird dabei adoptiert (bekommt eine Frist ab jetzt)');
// _pendingAt ist rein lokal — es steht nicht in WIRE_FIELDS und wird von der
// Eingangstür gestrippt, reist also nie über den Relay (Manipulations-Schutz:
// der Verfall hängt nicht an einem von außen setzbaren Feld).
const strippedWire = acceptIncomingWire(legacyAfter[0], 'chY');
ok(strippedWire !== null && strippedWire._pendingAt === undefined, '_pendingAt wird von acceptIncomingWire gestrippt — reist nie über den Relay');
ok(!JSON.stringify(strippedWire).includes('_pendingAt'), '… und steht nirgends in der Wire-Form');
localStorage.setItem(PENDING_KEY, JSON.stringify({}));

if (failed > 0) { console.error(`\n${failed} Check(s) FEHLGESCHLAGEN`); process.exit(1); }
console.log('\nAlle Checks bestanden.');
