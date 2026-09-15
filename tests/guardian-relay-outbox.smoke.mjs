// Aufgabe 812d — Smoke für die lokale Warteschlange der Kind→Verwalter-Bridge.
//
// Hintergrund: Seit die Bridge verschlossen läuft (812b), braucht das Kind den
// Schlüssel jedes Verwalter-Geräts, um senden zu können. Fehlte er, verfiel die
// Meldung still. Die Regel sagt aber: sie WARTET lokal und geht raus, sobald
// Schlüssel und Verbindung da sind.
//
// Hier stand „egal ob 48 Stunden oder 48 Jahre" — der alte Wortlaut von S2, der
// seit 1831 nicht mehr gilt (Warten hat eine Frist). Diese Warteschlange hat in
// der Zustell-Tabelle keine Zeile und darum auch keine Frist; was dieser Lauf
// misst, ist unverändert: dass nichts still verfällt.
//
// Prüft das ECHTE Modul (`src/app/lib/guardian-relay-outbox.ts`):
//
//   1) Kein Verwalter-Schlüssel → Meldung wartet lokal, nichts geht raus
//   2) Verwalter offline → Meldung wartet weiter (der Server puffert nichts)
//   3) Verwalter online + Schlüssel da → Meldung geht raus, Eintrag verschwindet
//   4) War-online-jetzt-offline: der alte Online-Beleg darf NICHT nachwirken
//   5) Kein Retry-Trommeln: erneuter Anlass sendet NICHT nochmal
//   6) Konstante Umschlag-Zahl: Nachreichung sieht auf der Leitung aus wie frisch
//   7) Zweitgerät des Verwalters taucht später auf → bekommt die Meldung nach
//   8) Teilweise unbrauchbarer Schlüssel → nichts wird fälschlich als zugestellt markiert
//   9) Dedupe: derselbe Fremde 500× → genau EIN wartender Eintrag
//
// Lauf:  npx tsx tests/guardian-relay-outbox.smoke.mjs

// ── localStorage-Ersatz + Browser-Globals (vor dem Import setzen) ────────────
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
globalThis.WebSocket = { OPEN: 1 };
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* schon gesetzt */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

const {
  enqueueGuardianRelay,
  flushGuardianRelayOutbox,
  noteGuardianPresence,
  loadGuardianRelays,
  resetGuardianRelayOnlineState,
} = await import("../src/app/lib/guardian-relay-outbox.ts");
const { openGuardianRelay } = await import("../src/app/lib/guardian-relay-crypto.ts");
const { forwardStrangerRequestToGuardians, notifyGuardiansOfChildDecision } =
  await import("../src/app/lib/parent-inbox.ts");

// ── Test-Helfer ──────────────────────────────────────────────────────────────
let failed = 0;
function ok(cond, msg) {
  if (cond) { console.log(`✓ ${msg}`); }
  else { failed++; console.error(`✗ ${msg}`); }
}

const KEY_ALGO = { name: "ECDSA", namedCurve: "P-256" };
async function makeDevice() {
  const kp = await crypto.subtle.generateKey(KEY_ALGO, true, ["sign", "verify"]);
  const publicKeyJwk = await crypto.subtle.exportKey("jwk", kp.publicKey);
  const privateKeyJwk = await crypto.subtle.exportKey("jwk", kp.privateKey);
  const raw = await crypto.subtle.exportKey("raw", kp.publicKey);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", raw));
  const deviceId = Array.from(hash.slice(0, 12)).map((b) => b.toString(16).padStart(2, "0")).join("");
  return { deviceId, publicKeyJwk, privateKeyJwk };
}

const IDENTITY_KEY = "aregoland_identity";
const CONTACTS_KEY = "aregoland_contacts";
const ROSTER_KEY = "aregoland_contact_device_rosters";

function beDevice(device, guardians = []) {
  localStorage.setItem(IDENTITY_KEY, JSON.stringify({
    deviceId: device.deviceId,
    publicKeyJwk: device.publicKeyJwk,
    privateKeyJwk: device.privateKeyJwk,
    guardians,
  }));
}

// WS-Attrappe: fängt ab, was auf die Leitung ginge.
let sent = [];
function attachWs(open = true) {
  sent = [];
  globalThis.window.__aregolandWs = {
    readyState: open ? 1 : 3,
    send: (s) => sent.push(JSON.parse(s)),
  };
}

const child = await makeDevice();
const guardianPhone = await makeDevice();
const guardianPc = await makeDevice();

// Eine EIGENE Meldung des Kindes (nicht die Fremd-Anfrage) — nur diese laufen durch
// die Outbox (Weg B). child_request_decision meldet dem Verwalter, wie das FSK-12-Kind
// eine Anfrage entschieden hat; Dedupe-Schlüssel ist die entschiedene Person.
const PAYLOAD = {
  t: "child_request_decision",
  from_device_id: "abc123def456abc123def456",
  from_display_name: "Fremde Person",
  decision: "accepted",
};

function knowGuardianPhone() {
  localStorage.setItem(CONTACTS_KEY, JSON.stringify([
    { deviceId: guardianPhone.deviceId, displayName: "Mama", publicKeyJwk: guardianPhone.publicKeyJwk, addedAt: "2026-01-01T00:00:00.000Z" },
  ]));
}
function knowRoster(devices) {
  localStorage.setItem(ROSTER_KEY, JSON.stringify({
    [guardianPhone.deviceId]: {
      devices: devices.map((d) => ({ deviceId: d.deviceId, publicKeyJwk: d.publicKeyJwk, isMain: false, updatedAt: "2026-01-01T00:00:00.000Z" })),
      updatedAt: "2026-01-01T00:00:00.000Z",
    },
  }));
}
function clearQueue() {
  localStorage.removeItem("aregoland_pending_guardian_relays");
}

// ── 1) Kein Verwalter-Schlüssel → wartet lokal ───────────────────────────────
beDevice(child, [guardianPhone.deviceId]);
localStorage.setItem(CONTACTS_KEY, JSON.stringify([]));
localStorage.setItem(ROSTER_KEY, JSON.stringify({}));
resetGuardianRelayOnlineState();
attachWs();

enqueueGuardianRelay(PAYLOAD);
await flushGuardianRelayOutbox();
ok(sent.length === 0, "Ohne Verwalter-Schlüssel geht nichts raus");
ok(loadGuardianRelays().length === 1, "Die Meldung wartet lokal, statt zu verfallen");

// ── 2) Schlüssel da, aber Verwalter offline → wartet weiter ──────────────────
knowGuardianPhone();
knowRoster([guardianPhone]);
noteGuardianPresence([]); // niemand online
ok(sent.length === 0, "Verwalter offline → nichts geht raus (der Server puffert nichts)");
ok(loadGuardianRelays().length === 1, "Die Meldung wartet weiter, bis der Verwalter erreichbar ist");

// ── 3) Verwalter geht online → Meldung geht raus und ist erledigt ────────────
noteGuardianPresence([guardianPhone.deviceId]);
await flushGuardianRelayOutbox();
ok(sent.length === 1, "Verwalter online → die wartende Meldung geht raus");
ok(sent[0]?.type === "guardian_relay", "Sie geht als verschlossener Umschlag raus");
ok(loadGuardianRelays().length === 0, "Nach dem Senden ist der Eintrag weg (Outbox geleert)");

beDevice(guardianPhone);
const opened = await openGuardianRelay(sent[0].sealed);
ok(opened?.from_display_name === PAYLOAD.from_display_name, "Der Verwalter sieht den Inhalt der nachgereichten Meldung");
ok(opened?.child_id === child.deviceId, "Die Kind-ID steckt im nachgereichten Umschlag");

// ── 4) War-online-jetzt-offline: der alte Beleg darf nicht nachwirken ────────
// (Befund: onlineNow wuchs nur — ein morgens online gesehener Verwalter galt
//  abends noch als erreichbar; die Meldung ging ins Leere und war "zugestellt".)
beDevice(child, [guardianPhone.deviceId]);
knowGuardianPhone();
knowRoster([guardianPhone]);
resetGuardianRelayOnlineState();
attachWs();
noteGuardianPresence([guardianPhone.deviceId]); // Verwalter war online …
await flushGuardianRelayOutbox();                // … aber die Schlange ist leer
noteGuardianPresence([]);                        // Verwalter geht offline
enqueueGuardianRelay(PAYLOAD);                   // JETZT kommt die eigene Meldung
await flushGuardianRelayOutbox();
ok(sent.length === 0, "Der alte Online-Beleg wirkt nicht nach — nichts geht ins Leere");
ok(loadGuardianRelays().length === 1, "Die Meldung wartet, bis der Verwalter WIEDER online ist");

// ── 5) Kein Retry-Trommeln ───────────────────────────────────────────────────
noteGuardianPresence([guardianPhone.deviceId]);
await flushGuardianRelayOutbox();
ok(sent.length === 1, "Erreichbar → einmal senden");
await flushGuardianRelayOutbox();
noteGuardianPresence([guardianPhone.deviceId]);
await flushGuardianRelayOutbox();
ok(sent.length === 1, "Weitere Anlässe senden NICHT nochmal — kein für den Server ablesbares Muster");

// ── 6) Konstante Umschlag-Zahl: Nachreichung ununterscheidbar von frisch ─────
beDevice(child, [guardianPhone.deviceId]);
knowGuardianPhone();
knowRoster([guardianPhone, guardianPc]); // beide Geräte bekannt
clearQueue();
resetGuardianRelayOnlineState();
attachWs();
// Frische Meldung, nur das Handy online:
enqueueGuardianRelay(PAYLOAD);
noteGuardianPresence([guardianPhone.deviceId]);
await flushGuardianRelayOutbox();
ok(sent.length === 1 && sent[0].sealed.length === 2,
   "Nur Handy online, aber für BEIDE Geräte verschlossen (Zahl = alle Geräte)");
// Nachreichung an den PC — muss dieselbe Umschlag-Zahl haben:
noteGuardianPresence([guardianPc.deviceId]);
await flushGuardianRelayOutbox();
ok(sent.length === 2 && sent[1].sealed.length === 2,
   "Nachreichung an den PC trägt gleich viele Umschläge — kein ablesbarer Zähler");

// ── 7) Zweitgerät erst später bekannt → bekommt die Meldung nach ─────────────
beDevice(child, [guardianPhone.deviceId]);
knowGuardianPhone();
localStorage.setItem(ROSTER_KEY, JSON.stringify({})); // PC noch unbekannt
clearQueue();
resetGuardianRelayOnlineState();
attachWs();
enqueueGuardianRelay(PAYLOAD);
noteGuardianPresence([guardianPhone.deviceId]);
await flushGuardianRelayOutbox();
ok(loadGuardianRelays().length === 1, "Ohne vollständige Geräte-Liste bleibt der Eintrag liegen");
knowRoster([guardianPhone, guardianPc]); // PC wird bekannt
noteGuardianPresence([guardianPc.deviceId]);
await flushGuardianRelayOutbox();
ok(loadGuardianRelays().length === 0, "PC bekannt + online → nachgereicht, Eintrag erledigt");
const lastSealed = sent[sent.length - 1].sealed;
beDevice(guardianPc);
ok((await openGuardianRelay(lastSealed)) !== null, "Der PC kann die nachgereichte Meldung öffnen");

// ── 8) Teil-Fehler beim Verschließen markiert nichts fälschlich ──────────────
beDevice(child, [guardianPhone.deviceId]);
knowGuardianPhone();
// Ein Zweitgerät mit KAPUTTEM Schlüssel in die Liste (deviceId passt nicht zum jwk):
localStorage.setItem(ROSTER_KEY, JSON.stringify({
  [guardianPhone.deviceId]: {
    devices: [{ deviceId: guardianPc.deviceId, publicKeyJwk: { kty: "EC", crv: "P-256", x: "AA", y: "BB" }, isMain: false, updatedAt: "2026-01-01T00:00:00.000Z" }],
    updatedAt: "2026-01-01T00:00:00.000Z",
  },
}));
clearQueue();
resetGuardianRelayOnlineState();
attachWs();
enqueueGuardianRelay(PAYLOAD);
noteGuardianPresence([guardianPhone.deviceId, guardianPc.deviceId]);
await flushGuardianRelayOutbox();
ok(sent.length === 0, "Lässt sich nicht für ALLE bekannten Geräte verschließen → nichts geht raus");
ok(loadGuardianRelays().length === 1, "Der Eintrag bleibt liegen, statt halb zugestellt zu gelten");

// ── 9) Dedupe: derselbe Fremde 500× → ein Eintrag ────────────────────────────
beDevice(child, [guardianPhone.deviceId]);
localStorage.setItem(CONTACTS_KEY, JSON.stringify([]));
localStorage.setItem(ROSTER_KEY, JSON.stringify({}));
clearQueue();
resetGuardianRelayOnlineState();
attachWs();
for (let i = 0; i < 500; i++) {
  enqueueGuardianRelay({ ...PAYLOAD, from_display_name: `Name ${i}` });
}
const queued = loadGuardianRelays();
ok(queued.length === 1, "500 Meldungen zur selben Person → genau EIN wartender Eintrag");
ok(queued[0].payload.from_display_name === "Name 499", "Der neueste Stand ersetzt den älteren");
enqueueGuardianRelay({ ...PAYLOAD, from_device_id: "999888777666555444333222" });
ok(loadGuardianRelays().length === 2, "Eine ANDERE Person ist ein eigener Eintrag");

// ── 10) Weg B (812h): Die Fremd-Anfrage wartet NICHT lokal, die eigene schon ──
// Über die echten Sender in parent-inbox.ts geprüft, nicht über enqueue direkt —
// nur so greift die Verzweigung in sendGuardianRelay.
beDevice(child, [guardianPhone.deviceId]);
knowGuardianPhone();
knowRoster([guardianPhone]);
clearQueue();
resetGuardianRelayOnlineState();
attachWs(false); // WS ZU: nichts kann sofort raus
// Fremd-Anfrage — darf NICHT in der Outbox landen (302: kein Fremd-Klartext, der wartet):
forwardStrangerRequestToGuardians({
  fromDeviceId: "beef00beef00beef00beef00",
  fromDisplayName: "Ein Fremder",
  kind: "message",
  preview: "Text des Fremden",
});
await new Promise((r) => setTimeout(r, 50)); // das fire-and-forget-Sealing durchlassen
const afterStranger = loadGuardianRelays();
ok(!afterStranger.some((i) => JSON.stringify(i.payload).includes("Ein Fremder")),
   "Fremd-Anfrage wartet NICHT lokal (Weg B: kein Fremd-Klartext in der Outbox)");
// Eigene Meldung des Kindes — MUSS warten (einmaliges Ereignis, kein Retry):
notifyGuardiansOfChildDecision({
  decision: "blocked",
  fromDeviceId: "beef00beef00beef00beef00",
  fromDisplayName: "Ein Fremder",
});
const afterDecision = loadGuardianRelays();
ok(afterDecision.some((i) => i.payload.t === "child_request_decision"),
   "Eigene Meldung des Kindes wartet lokal, bis sie zustellbar ist");

console.log(failed === 0 ? "\nAlle Prüfungen bestanden." : `\n${failed} Prüfung(en) fehlgeschlagen.`);
process.exit(failed === 0 ? 0 : 1);
