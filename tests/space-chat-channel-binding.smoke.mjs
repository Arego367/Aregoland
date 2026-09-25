// Aufgabe 976 — Raum-Chat-Kanalbindung: eine Nachricht darf nur in den Verlauf
// des Kanals, aus dessen WS-Raum sie kam.
//
// Der Fehler: der Empfangspfad SPEICHERTE unter dem Kanal des WS-Raums
// (`saveSpaceChatMessage(channel.id, …)`), arbeitete aber überall sonst mit
// `msg.channelId` — Sender-Key-Lookup, Signatur-Nutzlast, Warte-Puffer. Ein
// Vergleich der beiden fand nirgends statt; `msg.channelId` wurde im ganzen
// Trichter nur geloggt. Wer im Kanal Y lesen darf, konnte damit eine ECHTE, in Y
// gültig signierte Nachricht in den WS-Raum von X werfen: beim Empfänger, der in
// BEIDEN Kanälen Mitglied ist, lief sie glatt durch (Key über Y gefunden,
// Signatur deckt `channelId: Y` und ist gültig) und stand danach im Verlauf von
// X — mit dem Namen des echten Absenders. Kein Leck (Y darf er ohnehin lesen),
// aber ein Fremd-Kanal-Eintrag, der die KANAL-INVARIANTE bricht und danach still
// kaputt ist: `buildBackfillWire` lässt ihn ausgehend aus, er lässt sich also
// nie mehr nachliefern.
//
// Der Riegel sitzt in der Eingangstür (`acceptIncomingWire`), durch die alle vier
// Empfangswege gehen (direkt, Gossip, Backfill, Warte-Puffer-Retry): der Kanal
// ist jetzt PFLICHT-Parameter, und eine Nachricht mit abweichender `channelId`
// wird verworfen — fail-closed, dieselbe Regel wie ausgehend in
// `buildBackfillWire` (830), nur die andere Richtung.
//
// Geprüft wird die ECHTE Logik: echtes ECDSA-Paar, echte Sender-Keys, echter
// Speicher-Weg — kein Nachbau. Dazu am Ende der Quelltext des Bildschirms, weil
// die Bindung nur trägt, wenn ihn JEDER Empfangsweg mit `channel.id` aufruft.
//
// Seit 1686 dazu die Gegenrichtung (Abschnitt 8): der Sende-Weg schickt nur über
// die stehende Leitung des Kanals der Nachricht — und fragt sie, bevor er ein Ja
// zeigt oder weckt.
//
// Lauf:  npx tsx tests/space-chat-channel-binding.smoke.mjs

import { readFileSync } from 'node:fs';
import { warnPoint } from './gate-warn-point.mjs';
// 2457f: points that read source text or this machine report through warnPoint — they warn, they do not stop the gate (A28).

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? '✓ ' : '✗ ') + label);
  if (!cond) failed++;
};

// ── Browser-Ersatz vor dem Modul-Import ─────────────────────────────────────
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); },
  key: (i) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
};
globalThis.window = {
  location: { protocol: 'https:', host: 'localhost', origin: 'https://localhost' },
  addEventListener: () => {},
  removeEventListener: () => {},
  dispatchEvent: () => true,
};
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };

// Eigenbau-IndexedDB, nur was `chat-media.ts` hier nutzt — sonst läuft
// `externalizeMedia` in seinen Rückfall und der Speicher-Weg wäre eine Attrappe.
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

const { saveReceivedSenderKey } = await import('../src/app/lib/sender-keys.ts');
const {
  acceptIncomingWire,
  signSpaceChatMessage,
  verifySpaceChatMessage,
  encryptSpaceChatMessageWithKey,
  decryptSpaceChatMessage,
  saveSpaceChatMessage,
  loadSpaceChatMessages,
  buildBackfillWire,
} = await import('../src/app/lib/space-chats.ts');
const { generateSenderKeyBase64, deriveDeviceIdFromJwk } = await import('../src/app/auth/crypto.ts');

// Echtes ECDSA-P-256-Paar — die authorId ist der SHA-256 des Public-Keys, also
// self-authenticating wie in der App.
const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const privateKeyJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
const publicKeyJwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
const AUTHOR = await deriveDeviceIdFromJwk(publicKeyJwk);
const signingKey = { keyType: 'jwk', privateKeyJwk };

// Zwei Kanäle DESSELBEN Hauses, und der Empfänger ist in beiden Mitglied — der
// realistische Fall: der Angreifer wirft aus dem Nachbarkanal, den er selbst
// lesen darf. Sender-Keys hängen am Kanal, es gibt also je Kanal einen.
const CH_X = 'chan-x-team';
const CH_Y = 'chan-y-plausch';
const keyX = generateSenderKeyBase64();
const keyY = generateSenderKeyBase64();
saveReceivedSenderKey({ senderDeviceId: AUTHOR, channelId: CH_X, keyBase64: keyX, receivedAt: '2026-08-05T10:00:00.000Z' });
saveReceivedSenderKey({ senderDeviceId: AUTHOR, channelId: CH_Y, keyBase64: keyY, receivedAt: '2026-08-05T10:00:00.000Z' });

const plain = (id, channelId, text, timestamp = '2026-08-05T12:00:00.000Z') => ({
  id, channelId, authorId: AUTHOR, authorName: 'Alice Beispiel', text, timestamp, type: 'text',
});

// Eine echte Nachricht aus Y: signiert und mit dem Y-Key versiegelt, genau so wie
// sie im WS-Raum von Y über den Relay geht. Der Angreifer erfindet nichts, er
// leitet sie nur in den falschen Raum um.
const signedY = await signSpaceChatMessage(plain('msg-aus-y', CH_Y, 'Nur für den Plausch-Kanal'), signingKey, publicKeyJwk);
const wireY = await encryptSpaceChatMessageWithKey(signedY, keyY);

// ── 1) Der Angriff: nichts an der Nachricht selbst ist auffällig ────────────

const alsWaereSieAusY = await decryptSpaceChatMessage(wireY);
ok('die Nachricht aus Y ist beim Empfänger entschlüsselbar — er ist in Y ja Mitglied',
  alsWaereSieAusY.result === 'decrypted' && alsWaereSieAusY.msg.text === 'Nur für den Plausch-Kanal');
ok('… und ihre Signatur ist gültig (sie deckt channelId, aber mit dem Wert Y)',
  await verifySpaceChatMessage(alsWaereSieAusY.msg) === 'valid');
ok('… der Key-Lookup läuft über msg.channelId, findet also den Y-Key und nicht den des Raums, in dem der Frame kam',
  alsWaereSieAusY.msg.channelId === CH_Y);

// Der Riegel: derselbe Frame, abgesetzt im WS-Raum von X.
ok('aus dem WS-Raum von X wird sie NICHT angenommen (Kanal-Bindung, fail-closed)',
  acceptIncomingWire(wireY, CH_X) === null);
ok('… im WS-Raum von Y läuft dieselbe Nachricht ganz normal durch (Kontroll-Fall)',
  acceptIncomingWire(wireY, CH_Y) !== null);

// ── 2) Anker: was der Riegel verhindert ─────────────────────────────────────
//
// Ohne Bindung entschied allein der Absender, in welchen Verlauf seine Nachricht
// geht. Hier absichtlich AN der Tür vorbei gespeichert, damit der Schaden im
// Test festgehalten ist: eine Nachricht mit fremder channelId im Verlauf bricht
// die KANAL-INVARIANTE — und ist danach still kaputt, weil die AUSgehende Regel
// sie nicht mehr nachliefert.
const CH_OPFER = 'chan-opfer';
await saveSpaceChatMessage(CH_OPFER, alsWaereSieAusY.msg);
const eingeschmuggelt = loadSpaceChatMessages(CH_OPFER)[0];
ok('so sah der Schaden aus: ein Eintrag im Verlauf des einen Kanals, der die channelId des anderen trägt',
  eingeschmuggelt?.channelId === CH_Y && eingeschmuggelt.authorId === AUTHOR);
ok('… und er lässt sich nie mehr nachliefern — der Backfill lässt ihn ausgehend aus (830)',
  await buildBackfillWire({ msg: eingeschmuggelt, channelId: CH_OPFER, ownDeviceId: 'device-ich' }) === null);

// ── 3) Normalbetrieb unberührt: der ganze Weg für den RICHTIGEN Kanal ───────
//
// In der Reihenfolge, in der der Empfänger wirklich arbeitet
// (`processIncomingMsg`): Tür → entschlüsseln → Signatur → Verlauf.
const anDerTuer = acceptIncomingWire(wireY, CH_Y);
const entschluesselt = await decryptSpaceChatMessage(anDerTuer);
ok('die Nachricht kommt in ihrem eigenen Kanal durch Tür und Entschlüsselung', entschluesselt.result === 'decrypted');
ok('… ihre Signatur hält', await verifySpaceChatMessage(entschluesselt.msg) === 'valid');
await saveSpaceChatMessage(CH_Y, entschluesselt.msg);
const inY = loadSpaceChatMessages(CH_Y);
ok('… sie steht im Verlauf von Y', inY.length === 1 && inY[0].id === 'msg-aus-y');
ok('… und ist von dort ganz normal nachlieferbar (Kanal-Bindung erfüllt, Key passt)',
  (await buildBackfillWire({ msg: inY[0], channelId: CH_Y, ownDeviceId: 'device-ich' })) !== null);
ok('… im Verlauf von X ist nichts angekommen', loadSpaceChatMessages(CH_X).length === 0);

// Eine echte Nachricht AUS X kommt weiter an — der Riegel ist keine Sperre.
const wireX = await encryptSpaceChatMessageWithKey(
  await signSpaceChatMessage(plain('msg-aus-x', CH_X, 'Sitzung um 9'), signingKey, publicKeyJwk),
  keyX,
);
const ausX = acceptIncomingWire(wireX, CH_X);
ok('eine echte Nachricht aus X kommt im WS-Raum von X normal an', ausX !== null);
const ausXklar = await decryptSpaceChatMessage(ausX);
await saveSpaceChatMessage(CH_X, ausXklar.msg);
ok('… und landet im Verlauf von X', loadSpaceChatMessages(CH_X).some((m) => m.id === 'msg-aus-x'));

// ── 4) Fehlende oder leere channelId ────────────────────────────────────────
//
// Fail-closed auch hier — und das kostet keine Zustellung: eine verschlüsselte
// Nachricht ohne channelId ist ohnehin unzustellbar, weil der Sender-Key-Lookup
// über genau dieses Feld läuft. Der Check daneben belegt das am echten Pfad,
// statt es zu behaupten.
const ohneKanal = { ...wireY };
delete ohneKanal.channelId;
ok('eine Nachricht ohne channelId wird verworfen', acceptIncomingWire(ohneKanal, CH_Y) === null);
ok('… und wäre auch nie lesbar gewesen: der Key-Lookup läuft über channelId und greift ins Leere',
  (await decryptSpaceChatMessage(ohneKanal)).result === 'missing_key');
ok('eine leere channelId wird verworfen', acceptIncomingWire({ ...wireY, channelId: '' }, CH_Y) === null);
ok('ohne bekannten Ziel-Kanal wird gar nichts angenommen (leerer Pflicht-Parameter)',
  acceptIncomingWire(wireY, '') === null);
ok('… auch nicht, wenn beide Seiten leer sind (leer trifft nicht auf leer)',
  acceptIncomingWire({ ...wireY, channelId: '' }, '') === null);

// ── 5) Strenger Vergleich: kein Rütteln am Typ ──────────────────────────────
//
// `channelId` ist ein Feld von draußen. Ein Wert, der nur AUSSIEHT wie der Kanal
// (Liste mit einem Eintrag, Zahl, Prototyp-Name), darf nicht durchkommen — der
// Vergleich ist strikt und rettet damit auch die Speicher-Schlüssel, die aus
// diesem Feld gebildet werden.
ok('eine Liste, die zum Kanal-Namen stringifiziert, wird verworfen',
  acceptIncomingWire({ ...wireY, channelId: [CH_Y] }, CH_Y) === null);
ok('eine Zahl als channelId wird verworfen', acceptIncomingWire({ ...wireY, channelId: 42 }, CH_Y) === null);
ok('ein Objekt als channelId wird verworfen', acceptIncomingWire({ ...wireY, channelId: {} }, CH_Y) === null);
ok('„__proto__" als channelId wird verworfen', acceptIncomingWire({ ...wireY, channelId: '__proto__' }, CH_Y) === null);

// ── 6) MLS: dieselbe Tür — und dort ist sie die EINZIGE Trennung ────────────
//
// Bei Sender-Keys hängt der Schlüssel am KANAL, bei MLS am RAUM: der Group-Key
// eines Hauses entschlüsselt jede Nachricht jedes seiner Kanäle. Für MLS-Häuser
// ist die Kanal-Bindung darum die einzige Stelle, die die Kanäle eines Hauses im
// Verlauf auseinanderhält — sie greift vor jeder Entschlüsselung und braucht
// keinen Schlüssel, also gilt sie für beide Verfahren gleich.
const mlsWire = { id: 'msg-mls', channelId: CH_Y, authorId: AUTHOR, timestamp: '2026-08-05T12:05:00.000Z', text: '', authorName: '', mls: { epoch: 3, msg: 'AAAA' } };
ok('eine MLS-Nachricht aus Y wird im WS-Raum von X verworfen (Riegel greift vor jeder Entschlüsselung)',
  acceptIncomingWire(mlsWire, CH_X) === null);
ok('… und kommt in ihrem eigenen Kanal durch', acceptIncomingWire(mlsWire, CH_Y) !== null);

// ── 7) Der Bildschirm bindet JEDEN Empfangsweg an channel.id ───────────────
//
// Die Tür kann nur binden, was ihr den Kanal auch nennt. Die vier Empfangswege
// laufen im Bildschirm zusammen (`processIncomingMsg` plus die beiden
// Vor-Prüfungen im WS-Handler); jeder Aufruf MUSS `channel.id` übergeben — den
// Kanal DIESER WS-Verbindung. Zählt hier eine Stelle mehr oder weniger, ist das
// kein Test-Ärgernis, sondern der Hinweis, dass jemand einen Empfangsweg
// angefasst hat: dieser Choke-Point gehört angeschaut.
const SCREEN = readFileSync('src/app/components/SpacesScreen.tsx', 'utf8');
const callLines = SCREEN.split('\n').filter((l) => /=\s*acceptIncomingWire\(/.test(l));
warnPoint(callLines.length === 3, `der Bildschirm hat genau drei Aufrufe der Eingangstür (gefunden: ${callLines.length})`);
warnPoint(callLines.length > 0 && callLines.every((l) => l.includes(', channel.id)')),
  '… und jeder übergibt channel.id als Ziel-Kanal');
// Der Frame trägt bei `space-chat-backfill` selbst ein `channelId`-Feld. Es ist
// derselbe ungeprüfte Absender-Wert, nur eine Ebene höher — als Bindung wäre es
// wertlos (der Angreifer setzt beide Felder gleich).
warnPoint(!/acceptIncomingWire\([^)]*data\.channelId/.test(SCREEN),
  '… und keiner nimmt das channelId-FELD des Frames als Bindung');
// Die Tür läuft vor allem, was speichert oder parkt: der Trichter kennt sonst
// keinen Weg zum Verlauf.
const funnel = SCREEN.slice(
  SCREEN.indexOf('const processIncomingMsg'),
  SCREEN.indexOf('const retryPendingDecrypt = async'),
);
const atDoor = funnel.indexOf('acceptIncomingWire(');
const atBuffer = funnel.indexOf('addPendingDecrypt(');
const atHistory = funnel.indexOf('saveSpaceChatMessage(');
warnPoint(atDoor >= 0 && atBuffer > atDoor && atHistory > atDoor,
  '… und im Trichter steht die Tür vor Warte-Puffer und Verlauf');

// ── 8) Senden: nur über die stehende Leitung DIESES Kanals (1686) ───────────
//
// Die Gegenrichtung der Bindung. Bis 1686 liefen im Sende-Weg Speichern und
// Anzeigen unbedingt, das Senden stand dahinter unter
// `if (wsRef.current?.readyState === WebSocket.OPEN)` ohne `else`: bei toter
// Leitung stand die Nachricht im eigenen Verlauf, hinaus ging sie nie, und der
// Weck-Ruf (Push-Weg, kennt die Leitung nicht) weckte die anderen für sie.
// Jetzt fragt der Weg die Leitung nach dem letzten `await` und VOR allem, was
// ein Ja zeigt — und sie muss die Leitung des Kanals der Nachricht sein. Die
// Reihenfolge ist die ganze Zusage; darum wird sie hier am Quelltext gehalten.
const sendFn = SCREEN.slice(
  SCREEN.indexOf('const sendSpaceChatMsg = async'),
  SCREEN.indexOf('const handleSendFile = async'),
);
const atLastAwait = sendFn.lastIndexOf('await ');
const atLineCheck = sendFn.indexOf('!channelLineReady()');
const atSave = sendFn.indexOf('saveSpaceChatMessage(');
const atShow = sendFn.indexOf('setChatMessages(');
const atSend = sendFn.indexOf('.send(');
const atWake = sendFn.indexOf('wakeSpaceMembers(');
warnPoint(sendFn.length > 0 && [atLineCheck, atSave, atShow, atSend, atWake].every((i) => i >= 0),
  'Sende-Weg gefunden, mit Leitungs-Frage, Ablage, Anzeige, Versand und Weck-Ruf');
warnPoint(atLineCheck > atLastAwait,
  '… die Leitung wird nach dem letzten await gefragt');
warnPoint(atLineCheck < atSave && atLineCheck < atShow && atLineCheck < atSend && atLineCheck < atWake,
  '… und vor Ablage, Anzeige, Versand und Weck-Ruf');
warnPoint(/openChannelIdRef\.current !== signed\.channelId/.test(sendFn.slice(0, atSave)),
  '… die Frage verlangt den Kanal der Nachricht, nicht bloß irgendeine offene Leitung');
warnPoint(!/if \(wsRef\.current\?\.readyState === WebSocket\.OPEN\)/.test(sendFn),
  '… der Versand selbst steht nicht mehr hinter einem stillen readyState-Riegel');
const readyFn = SCREEN.slice(
  SCREEN.indexOf('const channelLineReady = () =>'),
  SCREEN.indexOf('const restoreUnsentText = '),
);
warnPoint(/readyState === WebSocket\.OPEN/.test(readyFn) && /channelJoinedRef\.current === ws/.test(readyFn),
  '„bereit" heißt offen UND vom Relay in den Raum aufgenommen');
warnPoint(/data\.type === "joined"[^\n]*roomId\)\)\s*\{\s*channelJoinedRef\.current = ws;/.test(SCREEN),
  '… und aufgenommen wird eine Leitung erst auf ihr eigenes `joined`');
const handleFn = SCREEN.slice(
  SCREEN.indexOf('const handleSendMessage = () =>'),
  SCREEN.indexOf('const sendSpaceChatMsg = async'),
);
warnPoint(handleFn.indexOf('!channelLineReady()') >= 0
  && handleFn.indexOf('!channelLineReady()') < handleFn.indexOf('clearChatInputDraft()'),
  'Eingabe: ohne Leitung wird nicht angenommen, bevor der Entwurf fällt');
warnPoint(/if \(!sent\) restoreUnsentText\(/.test(handleFn),
  '… und scheitert es erst nach dem Abschicken, kommt der Text zurück');
// Die Sprachnachricht (1686l): eine Aufnahme wird nirgends zurückgelegt. Darum
// wird ohne Leitung gar nicht erst aufgenommen, und scheitert die Sendung nach
// der Aufnahme, sagt die Absage, dass sie neu aufgenommen werden muss — statt
// „schick es noch einmal" für etwas zu versprechen, das es nicht mehr gibt.
const recordFn = SCREEN.slice(
  SCREEN.indexOf('const startRecording = async'),
  SCREEN.indexOf('const stopRecording = '),
);
warnPoint(recordFn.indexOf('!channelLineReady()') >= 0
  && recordFn.indexOf('!channelLineReady()') < recordFn.indexOf('getUserMedia('),
  'Aufnahme: ohne Leitung wird das Mikrofon gar nicht erst geöffnet');
warnPoint(/sendSpaceChatMsg\(msg\)\.then\(sent => \{\s*if \(!sent\) setRecordingLost\(true\);/.test(recordFn),
  '… und scheitert die Sendung danach, merkt sich die Absage die verlorene Aufnahme');
warnPoint(/recordingLost \? 'spaces\.sendLineDownRecording' : 'spaces\.sendLineDown'/.test(SCREEN)
  && /recordingLost \? `\$\{sendError\} \$\{t\('spaces\.recordingNotKept'\)\}`/.test(SCREEN),
  '… und sagt es: bei toter Leitung ein eigener Satz, bei der Verschlüsselung ein Zusatz');
const DE = JSON.parse(readFileSync('src/i18n/locales/de.json', 'utf8'));
warnPoint(/neu auf/.test(DE.spaces?.sendLineDownRecording ?? '') && !/schick/.test(DE.spaces?.sendLineDownRecording ?? '')
  && /neu auf/.test(DE.spaces?.recordingNotKept ?? ''),
  '… und die Sätze versprechen kein erneutes Schicken, sondern eine neue Aufnahme');

console.log(failed === 0 ? '\nAlle Checks bestanden.' : `\n${failed} Check(s) fehlgeschlagen.`);
process.exit(failed === 0 ? 0 : 1);
