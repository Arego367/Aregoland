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
//  10) stripLocalFields verwirft eine mediaId von draußen (ungedeckt von
//      Signatur und Ciphertext, also frei fälschbar) und lässt die Bytes in
//      Ruhe — der Empfänger vergibt über externalizeMedia seine eigene Id.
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

const { saveOwnSenderKey, saveReceivedSenderKey } = await import('../src/app/lib/sender-keys.ts');
const {
  encryptSpaceChatMessage,
  encryptSpaceChatMessageWithKey,
  decryptSpaceChatMessage,
  SenderKeyMissingError,
  addPendingDecrypt,
  loadPendingDecrypt,
  removePendingDecrypt,
  stripLocalFields,
} = await import('../src/app/lib/space-chats.ts');
const { generateSenderKeyBase64 } = await import('../src/app/auth/crypto.ts');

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

// 10) Empfangs-Seite: eine mediaId von draußen wird verworfen
// Der Sender-Fix allein genügt nicht: das Feld ist weder von der Signatur
// (`canonicalContent`) noch vom Ciphertext (`extractPayload`) gedeckt — ein
// Peer kann es also an eine fremde, gültig signierte Nachricht hängen und
// weiterfluten. Käme es neben `fileData` durch, stiege `externalizeMedia` aus
// (`if (!msg.fileData || msg.mediaId) return msg;`): die Bytes blieben als
// Base64 im localStorage liegen (Quota-Bombe, geschluckt vom stillen catch in
// saveSpaceChatMessage) und die Anzeige zeigte das untergeschobene Medium.
const injected = stripLocalFields({ ...wire, mediaId: 'cm-untergeschoben' });
ok(injected.mediaId === undefined, 'untergeschobene mediaId wird beim Empfang verworfen');
ok(injected.id === wire.id && injected.channelId === CHANNEL && !!injected.enc, 'stripLocalFields lässt Transport-Felder und Ciphertext unberührt');
// Die Bytes bleiben liegen — nur so bekommt externalizeMedia seinen Normalfall
// zurück und vergibt beim Auslagern eine frische, HIER gültige Id. Nähme der
// Strip die Bytes mit, zeigte die Blase ins Leere.
const withBytes = stripLocalFields({ ...msg, mediaId: 'cm-fremd' });
ok(withBytes.mediaId === undefined && withBytes.fileData === msg.fileData, 'stripLocalFields nimmt nur die Id, nie die Bytes');

if (failed > 0) { console.error(`\n${failed} Check(s) FEHLGESCHLAGEN`); process.exit(1); }
console.log('\nAlle Checks bestanden.');
