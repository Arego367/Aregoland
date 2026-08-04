// Aufgabe 936 — Raum-Chat-Replay: dieselbe Nachricht darf nicht zweimal in den
// Verlauf.
//
// Der Fehler: `msg.id` ist von KEINER Signatur gedeckt (`signaturePayload`
// deckt senderDeviceId, channelId, timestamp, contentHash — die `id` kennt es
// nicht). Ein Nur-Lese-Mitglied darf den WS-Raum betreten und sieht jeden
// Frame; es kann eine fremde, ECHT signierte Nachricht mit frischer `id`
// zurückwerfen. Beim Opfer lief sie durch den ganzen Empfangspfad: SeenSet
// blind (die id ist neu), Autor schreibberechtigt (es ist ja seine Nachricht),
// Signatur gültig — und `saveSpaceChatMessage` schob sie ohne jeden Vergleich
// in den Verlauf. Beliebig oft wiederholbar; der Kanal hält 500 Nachrichten,
// ein Replay-Lauf schob also den echten Verlauf hinaus.
//
// Der Riegel erkennt eine Nachricht an ihren SIGNATUR-BYTES wieder
// (`spaceChatMessageKey`), nicht an der `id`: kopieren kann ein Weiterleiter
// sie, neu erzeugen nicht. Geprüft wird hier die ECHTE Logik mit einem ECHTEN
// ECDSA-Paar und dem echten Speicher-Weg — kein Nachbau.
//
// Lauf:  npx tsx tests/space-chat-replay.smoke.mjs

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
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
  location: { protocol: "https:", host: "localhost", origin: "https://localhost" },
  addEventListener: () => {},
  removeEventListener: () => {},
  dispatchEvent: () => true,
};
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };

// Eigenbau-IndexedDB, nur was `chat-media.ts` hier nutzt. Ohne ihn liefe
// `externalizeMedia` in seinen Rückfall („Ablegen gescheitert → Bytes bleiben
// inline") und der Waisen-Check unten wäre eine Attrappe.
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

const {
  saveSpaceChatMessage,
  loadSpaceChatMessages,
  signSpaceChatMessage,
  verifySpaceChatMessage,
  isSpaceChatMessageStored,
  spaceChatMessageKey,
} = await import("../src/app/lib/space-chats.ts");
const { deriveDeviceIdFromJwk } = await import("../src/app/auth/crypto.ts");

// Echtes ECDSA-P-256-Paar — die authorId ist der SHA-256 des Public-Keys, also
// self-authenticating wie in der App.
const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const privateKeyJwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
const publicKeyJwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
const AUTHOR = await deriveDeviceIdFromJwk(publicKeyJwk);
const signingKey = { keyType: "jwk", privateKeyJwk };

const plain = (id, channelId, text, timestamp = "2026-08-04T12:00:00.000Z") => ({
  id, channelId, authorId: AUTHOR, authorName: "Alice Beispiel", text, timestamp, type: "text",
});
const sign = (msg) => signSpaceChatMessage(msg, signingKey, publicKeyJwk);

// ── 1) Der Angriff: echte Signatur, frische id ──────────────────────────────

const CH = "chan-replay";
const original = await sign(plain("msg-echt", CH, "Treffen um 15 Uhr"));
ok("die frisch signierte Nachricht ist gültig", await verifySpaceChatMessage(original) === "valid");

// Das ist der Kern des Fehlers, als Anker festgehalten: der Angreifer ändert
// NUR die id — und die Signatur bleibt gültig, weil sie die id nicht deckt.
// Es gibt also NICHTS in der Nachricht selbst, was den Replay verrät; nur der
// Blick in den Verlauf sieht ihn.
const replay = { ...original, id: "msg-gefaelscht-1" };
ok("eine Kopie mit frischer id ist WEITER gültig — die Signatur deckt die id nicht",
  await verifySpaceChatMessage(replay) === "valid");
ok("… beide tragen darum denselben Wiedererkennungs-Schlüssel",
  spaceChatMessageKey(replay) === spaceChatMessageKey(original));

await saveSpaceChatMessage(CH, original);
ok("das Original steht im Verlauf", loadSpaceChatMessages(CH).length === 1);

ok("der Riegel erkennt die Kopie als schon vorhanden", isSpaceChatMessageStored(CH, replay) === true);
const replaySaved = await saveSpaceChatMessage(CH, replay);
ok("… save meldet weiter: steht im Verlauf (true)", replaySaved === true);
ok("… aber der Verlauf bleibt bei EINER Nachricht", loadSpaceChatMessages(CH).length === 1);
ok("… und es ist die mit der echten id", loadSpaceChatMessages(CH)[0].id === "msg-echt");

// Beliebig wiederholbar war der Angriff — jede Runde mit frischer id.
for (let i = 2; i <= 20; i++) {
  await saveSpaceChatMessage(CH, { ...original, id: `msg-gefaelscht-${i}` });
}
ok("20 Runden mit je frischer id schieben den Verlauf nicht voll", loadSpaceChatMessages(CH).length === 1);

// ── 2) Echter Betrieb läuft unverändert weiter ──────────────────────────────

// Zweite, WIRKLICH andere Nachricht desselben Autors — sie muss ankommen.
const zweite = await sign(plain("msg-echt-2", CH, "Bringt Kuchen mit", "2026-08-04T12:05:00.000Z"));
ok("eine andere Nachricht desselben Autors ist kein Replay", isSpaceChatMessageStored(CH, zweite) === false);
await saveSpaceChatMessage(CH, zweite);
ok("… und landet normal im Verlauf", loadSpaceChatMessages(CH).length === 2);

// Sogar bei GLEICHEM Inhalt und gleichem Zeitstempel: ECDSA signiert mit
// Zufall, zwei Sende-Vorgänge tragen nie dieselben Signatur-Bytes.
const gleicherText = await sign(plain("msg-echt-3", CH, "Treffen um 15 Uhr"));
ok("zweimal derselbe Text ist zweimal eine echte Nachricht (eigene Signatur)",
  gleicherText.sig !== original.sig && isSpaceChatMessageStored(CH, gleicherText) === false);
await saveSpaceChatMessage(CH, gleicherText);
ok("… beide stehen im Verlauf", loadSpaceChatMessages(CH).length === 3);

// Nachlieferung (Backfill / Warte-Puffer-Retry): dieselbe Nachricht ein zweites
// Mal angeliefert darf nicht doppeln — eine noch fehlende muss aber ankommen.
await saveSpaceChatMessage(CH, original);
ok("eine erneut angelieferte, schon gespeicherte Nachricht doppelt nicht",
  loadSpaceChatMessages(CH).length === 3);
const nachgeliefert = await sign(plain("msg-echt-4", CH, "Bis später", "2026-08-04T11:00:00.000Z"));
await saveSpaceChatMessage(CH, nachgeliefert);
ok("… eine noch fehlende kommt weiter an (Nachlieferung bleibt heil)",
  loadSpaceChatMessages(CH).some((m) => m.id === "msg-echt-4"));

// ── 3) Unsignierte Bestands-/WebAuthn-Nachrichten ───────────────────────────

const ALT = "chan-alt";
await saveSpaceChatMessage(ALT, plain("alt-1", ALT, "aus alten Zeiten"));
await saveSpaceChatMessage(ALT, plain("alt-2", ALT, "aus alten Zeiten"));
ok("unsignierte Nachrichten mit verschiedener id bleiben zwei Nachrichten",
  loadSpaceChatMessages(ALT).length === 2);
await saveSpaceChatMessage(ALT, plain("alt-1", ALT, "aus alten Zeiten"));
ok("… dieselbe id doppelt sich trotzdem nicht (Rückfall auf die id)",
  loadSpaceChatMessages(ALT).length === 2);

// ── 4) Der Riegel darf keine SPERRE werden ──────────────────────────────────
//
// Ohne die Bedingung „nur eine wirklich geprüfte Signatur zählt als Kennung"
// entstünde aus dem Schutz ein Angriff: jemand schöbe eine unsignierte
// Nachricht mit der `sig` einer NOCH NICHT eingetroffenen echten vor — die
// echte sähe von da an wie ihr eigener Replay aus und käme nie an. Darum zählt
// `sig` nur zusammen mit `senderPublicKeyJwk` (genau das, was die Prüfung zu
// valid/invalid führt statt zu unsigned).
const SPERRE = "chan-sperre";
const nochNichtDa = await sign(plain("msg-kommt-noch", SPERRE, "wichtige Ansage"));
const vorgeschoben = { ...plain("vorgeschoben", SPERRE, "irgendwas"), sig: nochNichtDa.sig };
ok("eine Nachricht mit fremder sig, aber ohne Public-Key, gilt als unsigniert",
  spaceChatMessageKey(vorgeschoben) === "i:vorgeschoben");
await saveSpaceChatMessage(SPERRE, vorgeschoben);
ok("… sie sperrt die echte Nachricht NICHT aus", isSpaceChatMessageStored(SPERRE, nochNichtDa) === false);
await saveSpaceChatMessage(SPERRE, nochNichtDa);
ok("… die echte kommt normal an", loadSpaceChatMessages(SPERRE).some((m) => m.id === "msg-kommt-noch"));

// ── 5) Medien-Replay hinterlässt keine Waisen ───────────────────────────────
//
// Der Riegel greift VOR `externalizeMedia`. Sonst schriebe ein Replay seine
// Bytes jedes Mal neu in den Medien-Speicher, und der Verwurf gleich danach
// ließe sie als Waise liegen: im Verlauf käme nichts an, der Medien-Speicher
// liefe trotzdem voll.
const MED = "chan-medien";
const foto = await sign({
  ...plain("foto-1", MED, ""),
  type: "image",
  fileData: "data:image/png;base64," + "A".repeat(4096),
  fileName: "foto.png",
  fileMime: "image/png",
});
await saveSpaceChatMessage(MED, foto);
const gespeichert = loadSpaceChatMessages(MED)[0];
ok("die Medien-Nachricht liegt ausgelagert im Verlauf",
  gespeichert.fileData === undefined && !!gespeichert.mediaId);
const bytesNachOriginal = mediaRows.size;

for (let i = 1; i <= 5; i++) {
  await saveSpaceChatMessage(MED, { ...foto, id: `foto-gefaelscht-${i}` });
}
ok("fünf Medien-Replays doppeln den Verlauf nicht", loadSpaceChatMessages(MED).length === 1);
ok("… und legen keine einzige Waise im Medien-Speicher ab", mediaRows.size === bytesNachOriginal);

// ── 6) Zwei Läufe gleichzeitig ──────────────────────────────────────────────
//
// Der Vor-Blick allein reicht nicht: zwischen ihm und dem Schreiben wartet das
// Auslagern auf den Medien-Speicher. Kommen Original und Replay dicht
// hintereinander herein (direkt + Gossip, Backfill + Retry), sind BEIDE am
// Vor-Blick noch nicht im Verlauf — erst der zweite Blick, der im selben Zug
// wie das Schreiben läuft, hält sie auseinander.
const GLEICH = "chan-gleichzeitig";
const fotoB = await sign({
  ...plain("foto-b", GLEICH, ""),
  type: "image",
  fileData: "data:image/png;base64," + "B".repeat(4096),
  fileName: "foto-b.png",
  fileMime: "image/png",
});
await Promise.all([
  saveSpaceChatMessage(GLEICH, fotoB),
  saveSpaceChatMessage(GLEICH, { ...fotoB, id: "foto-b-gefaelscht" }),
]);
ok("zwei gleichzeitige Läufe derselben Nachricht legen sie nur einmal ab",
  loadSpaceChatMessages(GLEICH).length === 1);

console.log(failed === 0 ? "\nAlle Checks bestanden." : `\n${failed} Check(s) fehlgeschlagen.`);
process.exit(failed === 0 ? 0 : 1);
