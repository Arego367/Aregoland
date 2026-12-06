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
//      erst mit der Quittung des Geräts (1824)
//   4) War-online-jetzt-offline: der alte Online-Beleg darf NICHT nachwirken
//  4b) 1824 Fall 8: veraltete Momentaufnahme, Gerät weg → bleibt liegen, Weck-Ruf,
//      erneuter Versand beim nächsten Anlass, erledigt erst mit Quittung
//   5) Kein Retry-Trommeln: erneuter Anlass sendet NICHT nochmal, solange die
//      Quittung unterwegs sein kann
//  5b) Falsche Quittungen (Fremd-Gerät, fremde Unterschrift, falscher Stand,
//      falsches Kind) machen nichts zugestellt
//  5c) Späte Quittung eines ersetzten Stands trifft den neuen nicht
//  5d) Ein Verwalter-Gerät meldet sich an → wartende Meldung geht raus
//  5e) Alt-Einträge ohne relay_id: alte Zustell-Liste gilt nicht
//  5f) 1824i: Wiederholungen DERSELBEN Anmeldung trommeln nicht, eine NEUE
//      Anmeldung bedient wieder — auch ein Gerät, dessen Quittung noch aussteht
//  5g) 1824i: Eine neue Leitung räumt, was als „Quittung unterwegs" galt
//  11) 1824i: Ein von der 20-s-Drossel geschluckter Weck-Ruf wird nachgeholt
//   6) Konstante Umschlag-Zahl: Nachreichung sieht auf der Leitung aus wie frisch
//   7) Zweitgerät des Verwalters taucht später auf → bekommt die Meldung nach
//   8) Teilweise unbrauchbarer Schlüssel → nichts wird fälschlich als zugestellt markiert
//   9) Dedupe: derselbe Fremde 500× → genau EIN wartender Eintrag
//  10) 1885: Die Fremd-Anfrage WARTET, verschlossen — mit Verwalter-Schlüssel
//      ganz (Name + Vorschau), ohne Schlüssel nur als Rumpf (Kennung, Art, Zeit)
//  12) 1989: „nicht leer" ist nicht „vollständig" — das Verwalter-Gerät sagt in
//      seiner Quittung, wie viele Geräte sein Konto führt; kennt das Kind
//      weniger, bleibt die Meldung liegen. Die Zahl hat einen EIGENEN
//      unterschriebenen Abschnitt, die Haupt-Unterschrift deckt weiter genau die
//      alte Form (sonst räumte ein Kind-Gerät mit älterer App gar nichts mehr).
//      Vier Verfälschungen des Abschnitts, alle verworfen; die Zahl wird ERSETZT
//      statt hochgehalten (der Verwalter verliert ein Gerät → fertig); und die
//      Gegenprobe: kennt das Kind beide Geräte, räumt dieselbe Zahl
//  13) 1989f: KEINE Zahl heißt nicht „räumen" — der Rückfall „keine Zahl =
//      ältere App" ist weg (er war die Tür des vermittelnden Servers: die
//      Quittung reist als offenes JSON, zwei Felder zu streichen kostet ihn
//      nichts). Ohne Grund nennt die Quittung keine Zahl, gilt aber als
//      Quittung; wer die Zahl schon einmal genannt hat, verstummt nicht von
//      selbst; die Zahl kommt aus der eigenen Liste UND der Server-Antwort über
//      den eigenen Cluster (die eigene Liste allein ist direkt nach dem Koppeln
//      selbst veraltet); ein Speicher-Gerät zählt nicht mit.
//  15) 4351a: the queue travels to the child's own devices — a SISTER device
//      takes the entry in, sends it as itself, books the guardian's receipt;
//      the merge adds receipts and never takes them away, an older state of
//      the same thing does not replace a newer one, a forged key is refused.
//  14) 1989s: was ein schon geschriebenes Phantom beim KIND anrichtet und ob es
//      von selbst weggeht — Umschlag auch für das Phantom, Meldung bleibt
//      liegen, die kürzere Liste ersetzt die längere, danach wartet sie auf das
//      ECHTE zweite Gerät und geht mit dessen Quittung. Keine Spur bleibt.
//
// Lauf:  npx tsx tests/guardian-relay-outbox.smoke.mjs

// ── localStorage-Ersatz + Browser-Globals (vor dem Import setzen) ────────────
const store = new Map();
// 1885k: eine ECHTE Obergrenze, abschaltbar. Ohne sie kann kein Lauf messen, was
// bei vollem Speicher passiert — und genau das ist der Fall, um den es geht.
let quota = Infinity;
const belegung = () => [...store].reduce((n, [k, v]) => n + k.length + v.length, 0);
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => {
    v = String(v);
    const alt = store.has(k) ? k.length + store.get(k).length : 0;
    if (belegung() - alt + k.length + v.length > quota) {
      const e = new Error("QuotaExceededError"); e.name = "QuotaExceededError"; throw e;
    }
    store.set(k, v);
  },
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

// Weck-Rufe mitzählen: `sendWakeup` ruft `fetch(…/push/wakeup)`.
//
// 1989f: Dazu die Antwort des Servers auf `/identity/list` — die Frage eines
// Geräts nach seinem EIGENEN Cluster. Die Quittung stellt sie jetzt, statt der
// eigenen, womöglich noch nicht abgeglichenen Konto-Liste zu glauben. `cluster`
// ist, was der Server gerade antwortet; leer heißt „keine brauchbare Antwort",
// und genau das ist einer der gemessenen Fälle.
const wakes = [];
let cluster = [];
globalThis.fetch = async (url, init) => {
  if (String(url).includes("/push/wakeup")) {
    try { wakes.push(JSON.parse(init.body).target_device_id); } catch { /* egal */ }
  }
  if (String(url).includes("/identity/list")) {
    return {
      ok: true, status: 200,
      json: async () => ({ linked_identities: cluster.map((d) => ({
        device_id: d.deviceId, is_separated: 0, is_storage_device: d.storage ? 1 : 0,
      })) }),
    };
  }
  return { ok: true, status: 200, json: async () => ({}) };
};
// 3359: the device asks its cluster only with this run's session token — the
// real server answers a call without one 401.
(await import("../src/app/auth/session-token.ts")).setSessionToken("tok-1989f");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Waits for the STATE, not the clock: sealing and wake calls are asynchronous,
// and under gate load a fixed 80 ms is sometimes not enough (2490e).
async function until(cond, ms = 12_000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (await cond()) return true;
    await sleep(40);
  }
  return !!(await cond());
}

const { dropLocal, placeLocal, LOCAL_SHELF_MAX_CHARS } = await import("../src/app/lib/local-store.ts");
const {
  enqueueGuardianRelay,
  flushGuardianRelayOutbox,
  noteGuardianPresence,
  noteGuardianReturned,
  loadGuardianRelays,
  resetGuardianRelayOnlineState,
  setGuardianRelayAckWaitForTests,
  setGuardianBackGapForTests,
  buildGuardianRelayAck,
  handleGuardianRelayAck,
  guardianRelayTravellingState,
  adoptSiblingGuardianRelay,
  forgetSiblingGuardianRelay,
} = await import("../src/app/lib/guardian-relay-outbox.ts");
const { openGuardianRelay } = await import("../src/app/lib/guardian-relay-crypto.ts");
// 2912x: sign-on runs are folded per gap; the cases below test each sign-on on
// its own (gap 0) — the fold itself has its own case (5f2).
setGuardianBackGapForTests(0);
const { verifyAnyIdentitySignature } = await import("../src/app/auth/crypto.ts");
const { forwardStrangerRequestToGuardians, requestContactApproval } =
  await import("../src/app/lib/parent-inbox.ts");
const { setProbeEnabled, clearProbe, getProbeText } = await import("../src/app/lib/diagnostics.ts");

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
// die Outbox (Weg B). contact_scan_request bittet den Verwalter um einen vor Ort
// gescannten Kontakt; Dedupe-Schlüssel ist die gescannte Person. (Bis 3023 stand
// hier child_request_decision — die Meldung über ein Kind ab 12 gibt es nicht mehr.)
const PAYLOAD = {
  t: "contact_scan_request",
  from_device_id: "abc123def456abc123def456",
  from_display_name: "Fremde Person",
};

function knowGuardianPhone() {
  localStorage.setItem(CONTACTS_KEY, JSON.stringify([
    { deviceId: guardianPhone.deviceId, displayName: "Mama", publicKeyJwk: guardianPhone.publicKeyJwk, addedAt: "2026-01-01T00:00:00.000Z" },
  ]));
}
// 4456bc: the reports go only to PROVEN guardian devices — a list with a second
// device arrives the app's way (`./harness/prove-roster.mjs`); the phone's own
// one-device list is written as before.
const { proveRoster } = await import("./harness/prove-roster.mjs");
function knowRoster(devices) {
  localStorage.setItem(ROSTER_KEY, JSON.stringify({
    [guardianPhone.deviceId]: {
      devices: devices.map((d) => ({ deviceId: d.deviceId, publicKeyJwk: d.publicKeyJwk, isMain: false, updatedAt: "2026-01-01T00:00:00.000Z" })),
      updatedAt: "2026-01-01T00:00:00.000Z",
    },
  }));
  const others = devices.filter((d) => d.deviceId !== guardianPhone.deviceId);
  return others.length ? proveRoster(guardianPhone, others) : Promise.resolve(true);
}
// Die Quittung, wie `handleGuardianRelay` sie auf dem Verwalter-Gerät baut.
//
// 1989: `kontoGeraete` ist die Konto-Geräte-Liste, die DIESES Gerät führt — in
// der App sein eigener Speicher, hier nur um den Bau herum gesetzt und danach
// zurückgelegt. Ohne Angabe steht keine da, und die Quittung geht ohne Zahl
// raus, wie die eines Geräts mit älterer App.
const ACCOUNT_DEVICES_KEY = "aregoland_account_devices";
const EUDI_KEY = "aregoland_eudi_hash";
async function ackFrom(device, opened, eigene = [device], serverSagt = eigene) {
  // Die Quittung entsteht auf DIESEM Gerät: mit seiner Identität, seiner
  // Konto-Liste und seinem Konto-Anker. Die Identität gehört seit 1989f dazu —
  // die Quittung fragt den Server nach dem eigenen Cluster, und wer „ich" ist,
  // liest sie aus dem Speicher (`readOwnClusterDevices`), nicht aus einem
  // Argument.
  const vorher = {
    identity: localStorage.getItem(IDENTITY_KEY),
    roster: localStorage.getItem(ACCOUNT_DEVICES_KEY),
    eudi: localStorage.getItem(EUDI_KEY),
  };
  beDevice(device);
  localStorage.setItem(ACCOUNT_DEVICES_KEY, JSON.stringify(Object.fromEntries(
    eigene.map((d, i) => [d.deviceId, { deviceId: d.deviceId, publicKeyJwk: d.publicKeyJwk, isMain: i === 0 }]),
  )));
  localStorage.setItem(EUDI_KEY, "eudi-1989");
  cluster = serverSagt;
  try {
    return await buildGuardianRelayAck(
      { deviceId: device.deviceId, publicKeyJwk: device.publicKeyJwk, privateKeyJwk: device.privateKeyJwk },
      String(opened?.child_id ?? child.deviceId),
      String(opened?.relay_id ?? ""),
    );
  } finally {
    cluster = [];
    for (const [key, wert] of [[IDENTITY_KEY, vorher.identity], [ACCOUNT_DEVICES_KEY, vorher.roster], [EUDI_KEY, vorher.eudi]]) {
      if (wert === null) localStorage.removeItem(key);
      else localStorage.setItem(key, wert);
    }
  }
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
// 1584c F2: den Lauf ABWARTEN — ohne das prüfte die Zeile den Rest aus Abschnitt 1
// und blieb auch mit ausgebautem Präsenz-Riegel grün.
await flushGuardianRelayOutbox();
ok(sent.length === 0, "Verwalter offline → nichts geht raus (der Server puffert nichts)");
ok(loadGuardianRelays().length === 1, "Die Meldung wartet weiter, bis der Verwalter erreichbar ist");

// ── 3) Verwalter geht online → Meldung geht raus, erledigt erst mit Quittung ─
noteGuardianPresence([guardianPhone.deviceId]);
await flushGuardianRelayOutbox();
ok(sent.length === 1, "Verwalter online → die wartende Meldung geht raus");
ok(sent[0]?.type === "guardian_relay", "Sie geht als verschlossener Umschlag raus");
ok(loadGuardianRelays().length === 1 && loadGuardianRelays()[0].deliveredTo.length === 0,
   "1824: Verschickt ist nicht zugestellt — ohne Quittung bleibt der Eintrag liegen");

beDevice(guardianPhone);
const opened = await openGuardianRelay(sent[0].sealed);
ok(opened?.from_display_name === PAYLOAD.from_display_name, "Der Verwalter sieht den Inhalt der nachgereichten Meldung");
ok(opened?.child_id === child.deviceId, "Die Kind-ID steckt im nachgereichten Umschlag");
ok(typeof opened?.relay_id === "string" && opened.relay_id === loadGuardianRelays()[0]?.relayId,
   "Die relay_id des wartenden Stands steckt im Umschlag");
const ack3 = await ackFrom(guardianPhone, opened);
beDevice(child, [guardianPhone.deviceId]);
ok(await handleGuardianRelayAck(ack3), "Die Quittung des Verwalter-Geräts wird angenommen");
ok(loadGuardianRelays().length === 0, "Mit der Quittung ist der Eintrag weg (Outbox geleert)");

// ── 4) War-online-jetzt-offline: der alte Beleg darf nicht nachwirken ────────
// (Befund: onlineNow wuchs nur — ein morgens online gesehener Verwalter galt
//  abends noch als erreichbar; die Meldung ging ins Leere und war "zugestellt".)
beDevice(child, [guardianPhone.deviceId]);
knowGuardianPhone();
knowRoster([guardianPhone]);
clearQueue();
resetGuardianRelayOnlineState();
attachWs();
noteGuardianPresence([guardianPhone.deviceId]); // Verwalter war online …
await flushGuardianRelayOutbox();                // … aber die Schlange ist leer
noteGuardianPresence([]);                        // Verwalter geht offline
enqueueGuardianRelay(PAYLOAD);                   // JETZT kommt die eigene Meldung
await flushGuardianRelayOutbox();
ok(sent.length === 0, "Der alte Online-Beleg wirkt nicht nach — nichts geht ins Leere");
ok(loadGuardianRelays().length === 1, "Die Meldung wartet, bis der Verwalter WIEDER online ist");

// ── 4b) 1824 Fall 8: die Momentaufnahme ist VERALTET — das Gerät ist weg ─────
// Das versteckte Kind bekommt zwischen zwei Momentaufnahmen nichts. Die letzte
// sagt „online", das Gerät ist aber inzwischen offline: gesendet wird, eine
// Quittung kommt nie. Vor 1824 stand die Meldung hier als zugestellt da und war
// weg. Jetzt muss sie liegen bleiben, das Gerät geweckt werden und der nächste
// Anlass sie erneut schicken.
const staleGuardian = await makeDevice();   // eigenes Gerät: die Weck-Drossel je Ziel greift nicht
beDevice(child, [staleGuardian.deviceId]);
localStorage.setItem(CONTACTS_KEY, JSON.stringify([
  { deviceId: staleGuardian.deviceId, displayName: "Papa", publicKeyJwk: staleGuardian.publicKeyJwk, addedAt: "2026-01-01T00:00:00.000Z" },
]));
localStorage.setItem(ROSTER_KEY, JSON.stringify({
  [staleGuardian.deviceId]: { devices: [{ deviceId: staleGuardian.deviceId, publicKeyJwk: staleGuardian.publicKeyJwk, isMain: true, updatedAt: "2026-01-01T00:00:00.000Z" }], updatedAt: "2026-01-01T00:00:00.000Z" },
}));
clearQueue();
resetGuardianRelayOnlineState();
attachWs();
wakes.length = 0;
setGuardianRelayAckWaitForTests(150);
noteGuardianPresence([staleGuardian.deviceId]);   // Momentaufnahme: online
await flushGuardianRelayOutbox();
enqueueGuardianRelay(PAYLOAD);                     // … Gerät ist inzwischen weg
await flushGuardianRelayOutbox();
ok(sent.length === 1, "Fall 8: an das (vermeintlich) erreichbare Gerät wird gesendet");
ok(loadGuardianRelays().length === 1, "Fall 8: ohne Quittung bleibt die Meldung liegen — nicht still verloren");
ok(wakes.length === 0, "Fall 8: kein Weck-Ruf, solange die Quittung noch unterwegs sein kann");
await flushGuardianRelayOutbox();
ok(sent.length === 1, "Fall 8: während der Wartezeit schickt ein weiterer Anlass NICHT erneut");
await until(() => wakes.includes(staleGuardian.deviceId));
ok(wakes.includes(staleGuardian.deviceId), "Fall 8: bleibt die Quittung aus, wird das Gerät geweckt");
await flushGuardianRelayOutbox();
ok(sent.length === 2, "Fall 8: nach der Wartezeit schickt der nächste Anlass erneut");
beDevice(staleGuardian);
const opened4b = await openGuardianRelay(sent[1].sealed);
const ack4b = await ackFrom(staleGuardian, opened4b);
beDevice(child, [staleGuardian.deviceId]);
ok(await handleGuardianRelayAck(ack4b), "Fall 8: das zurückgekehrte Gerät quittiert");
ok(loadGuardianRelays().length === 0, "Fall 8: erst jetzt ist die Meldung erledigt");
setGuardianRelayAckWaitForTests(60_000);

// ── 5) Kein Retry-Trommeln ───────────────────────────────────────────────────
beDevice(child, [guardianPhone.deviceId]);
knowGuardianPhone();
knowRoster([guardianPhone]);
clearQueue();
resetGuardianRelayOnlineState();
attachWs();
enqueueGuardianRelay(PAYLOAD);
noteGuardianPresence([guardianPhone.deviceId]);
await flushGuardianRelayOutbox();
ok(sent.length === 1, "Erreichbar → einmal senden");
await flushGuardianRelayOutbox();
noteGuardianPresence([guardianPhone.deviceId]);
await flushGuardianRelayOutbox();
ok(sent.length === 1, "Solange die Quittung unterwegs sein kann, senden dieselben Anlässe NICHT nochmal");
// 1824i: Eine ANMELDUNG ist kein „derselbe Anlass" — wer sich gerade angemeldet
// hat, war beim Versand nicht verbunden und hat ihn sicher nicht bekommen. Sie
// bedient darum auch ein Gerät, dessen Quittung noch aussteht (Punkt 2 aus
// 1824i); gegen das Trommeln steht die Kennung je Anmeldung, siehe 5f.
noteGuardianReturned({ child_id: child.deviceId, pull_id: "anmeldung-5" });
await flushGuardianRelayOutbox();
ok(sent.length === 2, "Eine Anmeldung bedient das noch nicht quittierende Gerät erneut");
beDevice(guardianPhone);
const ack5 = await ackFrom(guardianPhone, await openGuardianRelay(sent[0].sealed));
beDevice(child, [guardianPhone.deviceId]);
await handleGuardianRelayAck(ack5);
noteGuardianPresence([guardianPhone.deviceId]);
await flushGuardianRelayOutbox();
noteGuardianReturned({ child_id: child.deviceId, pull_id: "anmeldung-6" });
await flushGuardianRelayOutbox();
ok(sent.length === 2 && loadGuardianRelays().length === 0,
   "Nach der Quittung löst nichts mehr Verkehr aus — auch keine Anmeldung");

// ── 5b) Falsche Quittungen machen nichts zugestellt ──────────────────────────
const stranger = await makeDevice();
clearQueue();
resetGuardianRelayOnlineState();
attachWs();
enqueueGuardianRelay(PAYLOAD);
noteGuardianPresence([guardianPhone.deviceId]);
await flushGuardianRelayOutbox();
beDevice(guardianPhone);
const opened5b = await openGuardianRelay(sent[0].sealed);
const echt = await ackFrom(guardianPhone, opened5b);
beDevice(child, [guardianPhone.deviceId]);
ok(!(await handleGuardianRelayAck(await ackFrom(stranger, opened5b))),
   "Quittung eines Fremd-Geräts (kein Verwalter-Gerät) wird verworfen");
ok(!(await handleGuardianRelayAck({ ...(await ackFrom(stranger, opened5b)), device_id: guardianPhone.deviceId })),
   "Fremde Unterschrift unter der Kennung des Verwalter-Geräts wird verworfen");
ok(!(await handleGuardianRelayAck({ ...echt, relay_id: "0".repeat(24) })),
   "Unterschrift passt nicht zur relay_id → verworfen");
ok(!(await handleGuardianRelayAck({ ...echt, child_id: stranger.deviceId })),
   "Quittung an ein anderes Kind → verworfen");
ok(loadGuardianRelays().length === 1 && loadGuardianRelays()[0].deliveredTo.length === 0,
   "Nach allen falschen Quittungen gilt die Meldung weiter als nicht zugestellt");

// ── 5c) Späte Quittung für einen ERSETZTEN Stand ─────────────────────────────
// 2138: dieselbe Entscheidung noch einmal — eine ANDERE Entscheidung hat seit
// 2138 ihren eigenen Schlüssel (Ereignis, kein Zustand) und ersetzt nichts.
enqueueGuardianRelay({ ...PAYLOAD, from_display_name: "Neuer Name" }); // gleicher Schlüssel, neuer Stand
ok(!(await handleGuardianRelayAck(echt)), "Die Quittung des alten Stands trifft den neuen nicht");
ok(loadGuardianRelays().length === 1 && loadGuardianRelays()[0].deliveredTo.length === 0,
   "Der neue Stand wartet weiter auf seine eigene Quittung");

// ── 5d) Ein Verwalter-Gerät meldet sich an → Meldung geht ohne Momentaufnahme raus
clearQueue();
resetGuardianRelayOnlineState();
attachWs();
noteGuardianPresence([]);                      // letzte Momentaufnahme: niemand online
enqueueGuardianRelay(PAYLOAD);
await flushGuardianRelayOutbox();
ok(sent.length === 0, "Momentaufnahme leer → nichts geht raus");
noteGuardianReturned({ child_id: stranger.deviceId });
await flushGuardianRelayOutbox();
ok(sent.length === 0, "Ein Anmelde-Rahmen für ein ANDERES Kind löst nichts aus");
noteGuardianReturned({ child_id: child.deviceId });
await flushGuardianRelayOutbox();
ok(sent.length === 1, "Ein Verwalter-Gerät meldet sich an → die wartende Meldung geht raus");

// ── 5f) Kein Trommeln: eine Anmeldung, ein Umschlag ──────────────────────────
// Gemessen (1824h, Fall 13): `relayToInbox` schickt den Anmelde-Rahmen bis zu 4×
// in 9 s, und jede Wiederholung löste einen eigenen Lauf aus — ein Gerät, das
// nicht quittiert, bekam dieselbe Meldung dreimal in 14 s.
clearQueue();
resetGuardianRelayOnlineState();
attachWs();
noteGuardianPresence([]);
enqueueGuardianRelay(PAYLOAD);
await flushGuardianRelayOutbox();
ok(sent.length === 0, "5f: Ausgangslage — niemand erreichbar, nichts geht raus");
for (const wiederholung of [1, 2, 3, 4]) {
  noteGuardianReturned({ child_id: child.deviceId, pull_id: "anmeldung-1" });
  await flushGuardianRelayOutbox();
  void wiederholung;
}
ok(sent.length === 1, "5f: vier Rahmen DERSELBEN Anmeldung → genau EIN Umschlag");
noteGuardianReturned({ child_id: child.deviceId, pull_id: "anmeldung-2" });
await flushGuardianRelayOutbox();
ok(sent.length === 2, "5f: eine NEUE Anmeldung bedient wieder — auch ohne Quittung auf die erste");
noteGuardianReturned({ child_id: child.deviceId });
await flushGuardianRelayOutbox();
ok(sent.length === 3, "5f: ein Rahmen OHNE Kennung (ältere App) wird bedient, statt ausgelassen");

// ── 5f2) 2912x: eine Flut frischer Anmelde-Rahmen ist EIN Lauf je Abstand ─────
// Der Rahmen ist unbeglaubigt; jeder Lauf verschließt und sendet alles neu.
// Innerhalb des Abstands wird nichts verschluckt, sondern zu EINEM Nachlauf
// am Ende des Abstands gefaltet.
clearQueue();
resetGuardianRelayOnlineState();
attachWs();
noteGuardianPresence([]);
enqueueGuardianRelay(PAYLOAD);
await flushGuardianRelayOutbox();
setGuardianBackGapForTests(300);
for (const n of [1, 2, 3, 4, 5]) {
  noteGuardianReturned({ child_id: child.deviceId, pull_id: `flut-${n}` });
  await flushGuardianRelayOutbox();
}
ok(sent.length === 1, "5f2: fünf frische Rahmen im Abstand → sofort genau EIN Umschlag");
await until(() => sent.length >= 2, 3000);
await flushGuardianRelayOutbox();
await sleep(400);
ok(sent.length === 2, "5f2: … und am Ende des Abstands genau EIN Nachlauf für den Rest");
setGuardianBackGapForTests(0);
resetGuardianRelayOnlineState();

// ── 5g) Eine neue Leitung räumt, was als „Quittung unterwegs" galt ───────────
// Gemessen (1824h, 15a): nach einem Server-Neustart verbanden beide Seiten neu,
// die Meldung kam trotzdem nicht — das Gerät galt noch als „wartet auf Quittung",
// und der Ablauf der Frist sendet selbst nichts.
clearQueue();
resetGuardianRelayOnlineState();
attachWs();
noteGuardianPresence([guardianPhone.deviceId]);
enqueueGuardianRelay(PAYLOAD);
await flushGuardianRelayOutbox();
ok(sent.length === 1, "5g: der Versand geht an das (vermeintlich) erreichbare Gerät");
noteGuardianPresence([guardianPhone.deviceId]);           // Antwort auf dieselbe Leitung
await flushGuardianRelayOutbox();
ok(sent.length === 1, "5g: auf derselben Leitung bleibt die Quittung unterwegs — kein zweiter Umschlag");
noteGuardianPresence([guardianPhone.deviceId], { reconnected: true }); // NEUE Leitung
await flushGuardianRelayOutbox();
ok(sent.length === 2, "5g: nach dem Neuverbinden geht die Meldung sofort erneut raus");

// ── 5e) Einträge von vor 1824: alte Zustell-Liste gilt nicht als Quittung ────
localStorage.setItem("aregoland_pending_guardian_relays", JSON.stringify([
  { key: "contact_scan_request:abc123def456abc123def456", payload: PAYLOAD, createdAt: 1, deliveredTo: [guardianPhone.deviceId] },
]));
const migriert = loadGuardianRelays();
ok(migriert.length === 1 && typeof migriert[0].relayId === "string" && migriert[0].relayId.length > 0,
   "Ein Alt-Eintrag bekommt eine relay_id");
ok(migriert[0].deliveredTo.length === 0,
   "Seine alte Zustell-Liste (aus der Momentaufnahme) wird verworfen — er geht noch einmal an jedes Gerät");
ok(loadGuardianRelays()[0].relayId === migriert[0].relayId, "Die vergebene relay_id bleibt stehen");

// ── 6) Konstante Umschlag-Zahl: Nachreichung ununterscheidbar von frisch ─────
beDevice(child, [guardianPhone.deviceId]);
knowGuardianPhone();
await knowRoster([guardianPhone, guardianPc]); // beide Geräte bekannt (belegt)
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
beDevice(guardianPhone);
const ack7a = await ackFrom(guardianPhone, await openGuardianRelay(sent[0].sealed));
beDevice(child, [guardianPhone.deviceId]);
await handleGuardianRelayAck(ack7a);
ok(loadGuardianRelays().length === 1, "Ohne vollständige Geräte-Liste bleibt der Eintrag liegen");
await knowRoster([guardianPhone, guardianPc]); // PC wird bekannt (belegt)
noteGuardianPresence([guardianPc.deviceId]);
await flushGuardianRelayOutbox();
const lastSealed = sent[sent.length - 1].sealed;
beDevice(guardianPc);
const opened7 = await openGuardianRelay(lastSealed);
ok(opened7 !== null, "Der PC kann die nachgereichte Meldung öffnen");
const ack7b = await ackFrom(guardianPc, opened7);
beDevice(child, [guardianPhone.deviceId]);
await handleGuardianRelayAck(ack7b);
ok(loadGuardianRelays().length === 0, "PC bekannt + quittiert → nachgereicht, Eintrag erledigt");

// ── 8) Teil-Fehler beim Verschließen markiert nichts fälschlich ──────────────
// 4456bc: a proven list carries only keys that are their devices' own — the
// device that cannot be sealed for is a second guardian known by a KAPUTTEN key
// (deviceId passt nicht zum jwk): it is named, and nothing goes out half.
beDevice(child, [guardianPhone.deviceId, guardianPc.deviceId]);
localStorage.setItem(CONTACTS_KEY, JSON.stringify([
  { deviceId: guardianPhone.deviceId, displayName: "Mama", publicKeyJwk: guardianPhone.publicKeyJwk, addedAt: "2026-01-01T00:00:00.000Z" },
  { deviceId: guardianPc.deviceId, displayName: "Mama PC", publicKeyJwk: { kty: "EC", crv: "P-256", x: "AA", y: "BB" }, addedAt: "2026-01-01T00:00:00.000Z" },
]));
localStorage.setItem(ROSTER_KEY, JSON.stringify({}));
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

// ── 10) 1885: Die Fremd-Anfrage WARTET — verschlossen, nicht im Klartext ─────
// Über die echten Sender in parent-inbox.ts geprüft, nicht über enqueue direkt —
// nur so greift der Weg, den ein Fremder wirklich auslöst.
//
// Gestartet wird im KAPUTTEN Zustand, den der Befund nennt (1885): Verwalter-
// Schlüssel da, WS zu. Bis 1885 verfiel die Anfrage genau hier, und niemand
// erfuhr es — weder das Kind noch der Verwalter.
const STRANGER = "beef00beef00beef00beef00";
const hatKlartext = (text) =>
  loadGuardianRelays().some((i) => JSON.stringify(i.payload).includes(text));

{
  beDevice(child, [guardianPhone.deviceId]);
  knowGuardianPhone();
  knowRoster([guardianPhone]);
  clearQueue();
  resetGuardianRelayOnlineState();
  attachWs(false); // WS ZU: nichts kann sofort raus
  forwardStrangerRequestToGuardians({
    fromDeviceId: STRANGER,
    fromDisplayName: "Ein Fremder",
    kind: "message",
    preview: "Text des Fremden",
  });
  await until(() => loadGuardianRelays().length > 0); // das Verschließen ist asynchron
  const warten = loadGuardianRelays();
  ok(warten.length === 1, "WS zu → die Fremd-Anfrage WARTET (vorher: verfiel spurlos)");
  ok(!hatKlartext("Ein Fremder") && !hatKlartext("Text des Fremden"),
     "… und weder Name noch Vorschau liegen dabei im Klartext (302)");
  ok(warten[0]?.payload?.t === "stranger_request" && warten[0]?.payload?.from_device_id === STRANGER,
     "… im Klartext steht nur der Rumpf: Sorte und Absender-Kennung");
  ok(typeof warten[0]?.payload?.at === "number" && warten[0].payload.at > 0,
     "… und der Zeitpunkt, an dem angeklopft wurde");
  ok(Array.isArray(warten[0]?.sealed) && warten[0].sealed.length === 1
     && warten[0].sealedFor?.[0] === guardianPhone.deviceId,
     "… der Rest wartet als fertiger Umschlag für das bekannte Verwalter-Gerät");

  // Gegenprobe auf die Messung selbst: die Klartext-Suche FINDET etwas, wenn
  // welches da ist — eine eigene Meldung des Kindes trägt ihren Namen offen.
  requestContactApproval({ fromDeviceId: STRANGER, fromDisplayName: "Ein Fremder" });
  ok(hatKlartext("Ein Fremder"),
     "Gegenprobe: bei einer EIGENEN Meldung findet dieselbe Suche den Klartext sehr wohl");
  loadGuardianRelays(); // (die eigene Meldung darf für den Rest liegen bleiben)
}

// Leitung und Verwalter kommen zurück → die Anfrage geht raus und lässt sich öffnen.
{
  attachWs();
  noteGuardianPresence([guardianPhone.deviceId]);
  await flushGuardianRelayOutbox();
  const rahmen = sent.filter((f) => f.type === "guardian_relay");
  ok(rahmen.length >= 1, "Verwalter wieder erreichbar → die gewartete Anfrage geht raus");
  let geoeffnet = null;
  for (const f of rahmen) {
    beDevice(guardianPhone);
    const auf = await openGuardianRelay(f.sealed);
    if (auf?.t === "stranger_request") { geoeffnet = auf; break; }
  }
  beDevice(child, [guardianPhone.deviceId]);
  ok(geoeffnet?.from_display_name === "Ein Fremder" && geoeffnet?.preview === "Text des Fremden",
     "Beim Verwalter kommen Name UND Vorschau an — wie heute im guten Fall");
  ok(typeof geoeffnet?.relay_id === "string" && geoeffnet.relay_id.length > 0,
     "… und sie trägt eine relay_id, quittiert wird also wie bei jeder anderen Meldung");

  // Erst die Quittung räumt sie weg — nicht der eigene Sende-Erfolg.
  ok(loadGuardianRelays().some((i) => i.payload.t === "stranger_request"),
     "Verschickt ist nicht zugestellt: sie wartet weiter auf die Quittung");
  const quittung = await ackFrom(guardianPhone, geoeffnet);
  ok(await handleGuardianRelayAck(quittung), "Die Quittung des Verwalter-Geräts wird angenommen");
  ok(!loadGuardianRelays().some((i) => i.payload.t === "stranger_request"),
     "… und erst sie räumt die Fremd-Anfrage weg");
}

// ── 10b) Gar kein Verwalter-Schlüssel → nur der Rumpf wartet ────────────────
// Der gemessene Fall (1885d): der Server liefert KEINEN Verwalter-Schlüssel
// (374), das Kind lernt ihn live aus dem Anwesenheits-Signal — ein Kind-Gerät,
// das noch nie zeitgleich mit einem Verwalter online war, hat also keinen.
// Verschließen ist dann unmöglich, und Klartext darf nicht liegen bleiben.
{
  beDevice(child, [guardianPhone.deviceId]);
  localStorage.setItem(CONTACTS_KEY, JSON.stringify([]));
  localStorage.setItem(ROSTER_KEY, JSON.stringify({}));
  clearQueue();
  resetGuardianRelayOnlineState();
  attachWs();
  forwardStrangerRequestToGuardians({
    fromDeviceId: STRANGER,
    fromDisplayName: "Ein Fremder",
    kind: "call",
  });
  await until(() => loadGuardianRelays().length > 0);
  const rumpf = loadGuardianRelays();
  ok(rumpf.length === 1, "Kein Verwalter-Schlüssel → der Rumpf wartet (statt zu verfallen)");
  ok(!rumpf[0].sealed, "… ohne Umschlag, denn verschließen war unmöglich");
  ok(!hatKlartext("Ein Fremder"), "… und der Name ist weg, nicht etwa im Klartext gelandet");
  ok(rumpf[0].payload.from_device_id === STRANGER && rumpf[0].payload.kind === "call",
     "… Kennung und Art bleiben — ohne sie kann der Verwalter nichts zuordnen");

  // Der Schlüssel kommt nach → der Rumpf geht raus wie jede eigene Meldung.
  knowGuardianPhone();
  knowRoster([guardianPhone]);
  noteGuardianPresence([guardianPhone.deviceId]);
  await flushGuardianRelayOutbox();
  const rahmen = sent.filter((f) => f.type === "guardian_relay");
  ok(rahmen.length >= 1, "Schlüssel da → der Rumpf geht raus");
  beDevice(guardianPhone);
  let auf = null;
  for (const f of rahmen) { const a = await openGuardianRelay(f.sealed); if (a?.t === "stranger_request") { auf = a; break; } }
  beDevice(child, [guardianPhone.deviceId]);
  ok(auf?.from_device_id === STRANGER && auf?.kind === "call",
     "Beim Verwalter kommt an, DASS und WANN angeklopft wurde — mit der Kennung");
  ok(auf?.from_display_name === undefined,
     "… und ohne den Namen: im schlechten Fall weniger, aber nicht mehr nichts");
}

// ── 10c) Dedupe über den echten Weg: derselbe Fremde stapelt nicht ──────────
{
  clearQueue();
  resetGuardianRelayOnlineState();
  attachWs(false);
  for (let i = 0; i < 5; i++) {
    forwardStrangerRequestToGuardians({ fromDeviceId: STRANGER, fromDisplayName: `Fremder ${i}`, kind: "message", preview: "x" });
  }
  await until(() => loadGuardianRelays().length > 0);
  ok(loadGuardianRelays().length === 1, "Fünf Anläufe desselben Fremden → EIN wartender Eintrag");
  forwardStrangerRequestToGuardians({ fromDeviceId: "999888777666555444333222", fromDisplayName: "Zweiter", kind: "message", preview: "y" });
  await until(() => loadGuardianRelays().some((i) => i.payload.from_device_id === "999888777666555444333222"));
  ok(loadGuardianRelays().length === 2, "Ein ANDERER Fremder ist ein eigener Eintrag");
}

// ── 10d) A contact request that the sender resends reaches the guardians once a day ──
{
  const ASKER = "777666555444333222111000";
  clearQueue();
  resetGuardianRelayOnlineState();
  attachWs(false);
  const t0 = Date.now();
  forwardStrangerRequestToGuardians({ fromDeviceId: ASKER, fromDisplayName: "Fragt an", kind: "connect" }, t0);
  await until(() => loadGuardianRelays().some((i) => i.payload.from_device_id === ASKER));
  clearQueue();
  forwardStrangerRequestToGuardians({ fromDeviceId: ASKER, fromDisplayName: "Fragt an", kind: "connect" }, t0 + 15 * 60_000);
  await new Promise((r) => setTimeout(r, 200));
  ok(!loadGuardianRelays().some((i) => i.payload.from_device_id === ASKER),
     "A resent contact request (15 min later) is not forwarded a second time");
  forwardStrangerRequestToGuardians({ fromDeviceId: ASKER, fromDisplayName: "Fragt an", kind: "connect" }, t0 + 25 * 60 * 60_000);
  await until(() => loadGuardianRelays().some((i) => i.payload.from_device_id === ASKER));
  ok(loadGuardianRelays().some((i) => i.payload.from_device_id === ASKER),
     "… a day later it is forwarded again");
}

// Eigene Meldung des Kindes — MUSS weiter warten (unverändert).
clearQueue();
requestContactApproval({ fromDeviceId: STRANGER, fromDisplayName: "Ein Fremder" });
const afterDecision = loadGuardianRelays();
ok(afterDecision.some((i) => i.payload.t === "contact_scan_request"),
   "Eigene Meldung des Kindes wartet lokal, bis sie zustellbar ist");

// ── 11) 1824i: Ein von der Drossel geschluckter Weck-Ruf wird nachgeholt ─────
// `sendWakeup` lässt je ZIEL nur einen Ruf in 20 s durch. Für diese
// Warteschlange war das ein stiller Ausfall: Wurde ein Gerät kurz zuvor schon
// gerufen, fiel der Ruf ganz aus — gemessen (1824i), und ein zweiter Versuch
// kam von allein nie. Der Ruf gilt einem Gerät, von dem wir WISSEN, dass es die
// Meldung nicht hat.
//
// 3313: EINE Meldung weckt ein Gerät EINMAL. Bis dahin weckte jeder Lauf (jede
// Neuverbindung des Kindes) jedes Gerät, das noch nicht quittiert hatte, und ein
// Gerät, das nie zurückkam, bekam „Neue Familien-Meldung" immer wieder für
// dieselbe alte Meldung. Der Nachschlag gilt darum jetzt einer NEUEN Meldung,
// deren Ruf in die Drossel des ersten fällt.
//
// Dieser Fall wartet die ECHTEN 20 s ab. Eine gestellte Uhr würde hier nichts
// beweisen: gemessen werden soll ja genau, dass der Nachschlag die echte Drossel
// überdauert.
{
  const { MESSAGE_WAKEUP_THROTTLE_MS } = await import("../src/app/lib/signal/push-wakeup.ts");
  const spaetGeraet = await makeDevice();      // eigenes Ziel: keine fremde Drossel
  beDevice(child, [spaetGeraet.deviceId]);
  localStorage.setItem(CONTACTS_KEY, JSON.stringify([
    { deviceId: spaetGeraet.deviceId, displayName: "Papa", publicKeyJwk: spaetGeraet.publicKeyJwk, addedAt: "2026-01-01T00:00:00.000Z" },
  ]));
  localStorage.setItem(ROSTER_KEY, JSON.stringify({
    [spaetGeraet.deviceId]: { devices: [{ deviceId: spaetGeraet.deviceId, publicKeyJwk: spaetGeraet.publicKeyJwk, isMain: true, updatedAt: "2026-01-01T00:00:00.000Z" }], updatedAt: "2026-01-01T00:00:00.000Z" },
  }));
  clearQueue();
  resetGuardianRelayOnlineState();
  attachWs();
  wakes.length = 0;
  setGuardianRelayAckWaitForTests(300);
  const rufe = () => wakes.filter((w) => w === spaetGeraet.deviceId).length;

  noteGuardianPresence([]);                    // Stand: offline → Weck-Ruf sofort
  enqueueGuardianRelay(PAYLOAD);
  await flushGuardianRelayOutbox();
  await until(() => rufe() === 1); // der Ruf selbst ist best-effort und asynchron
  ok(rufe() === 1, "11: der erste Weck-Ruf geht raus");
  await until(() => (loadGuardianRelays()[0]?.wokenFor ?? []).includes(spaetGeraet.deviceId));
  ok((loadGuardianRelays()[0]?.wokenFor ?? []).includes(spaetGeraet.deviceId),
     "11 (3313): die Meldung merkt sich, dass das Gerät für sie geweckt ist");

  // 3313: ein weiterer Lauf (Neuverbindung des Kindes) weckt für DIESELBE Meldung
  // nicht noch einmal — auch nicht, wenn das Gerät online scheint, bedient wird
  // und die Quittung ausbleibt.
  await flushGuardianRelayOutbox();
  noteGuardianPresence([spaetGeraet.deviceId]); // Stand sagt jetzt online (in Wahrheit weg)
  await flushGuardianRelayOutbox();
  // feste-wartezeit-ok: belegt, dass nach Ablauf der Quittungs-Frist kein Ruf kommt
  await sleep(1500);
  ok(rufe() === 1, "11 (3313): dieselbe Meldung weckt dasselbe Gerät kein zweites Mal");

  // Eine NEUE Meldung weckt wieder — ihr Ruf fällt aber in die 20-s-Drossel des
  // ersten und muss nachgeholt werden.
  noteGuardianPresence([]);
  enqueueGuardianRelay({ ...PAYLOAD, from_device_id: "fed456fed456fed456fed456" });
  await flushGuardianRelayOutbox();
  // feste-wartezeit-ok: belegt, dass die 20-s-Drossel den Ruf NICHT durchlässt
  await sleep(1500);
  ok(rufe() === 1, "11: der Ruf für die neue Meldung fällt der 20-s-Drossel zum Opfer — noch kein neuer");
  await until(() => rufe() >= 2, MESSAGE_WAKEUP_THROTTLE_MS + 12_000);
  ok(rufe() === 2,
     "11: … und wird nachgeholt, sobald die Drossel ihn durchlässt (vorher: fiel ganz aus)");
  setGuardianRelayAckWaitForTests(60_000);
}


// ── 12) 1885k: der volle Speicher — ein Nein muss so wahr sein wie ein Ja ───
// Gestartet wird im KAPUTTEN Zustand, den der Befund nennt: der Schlüssel-
// Speicher lehnt ab. Bis 1885k meldete das Einreihen dann `false`, obwohl das
// Nachhol-Brett den Stand aufgefangen hatte und die Meldung sehr wohl wartete.
{
  beDevice(child, [guardianPhone.deviceId]);
  knowGuardianPhone();
  knowRoster([guardianPhone]);
  clearQueue();
  dropLocal("aregoland_pending_guardian_relays");
  resetGuardianRelayOnlineState();
  attachWs(false);
  quota = belegung() + 200;   // ab jetzt geht praktisch nichts mehr hinein
  const angenommen = enqueueGuardianRelay({ ...PAYLOAD, from_device_id: "cafe00cafe00cafe00cafe00" });
  const wartet = loadGuardianRelays().some((i) => i.payload.from_device_id === "cafe00cafe00cafe00cafe00");
  quota = Infinity;
  ok(wartet, "Voller Speicher: die eigene Meldung wartet trotzdem (das Nachhol-Brett fängt sie)");
  // Und die Antwort an den Aufrufer bleibt STRENG — bewusst. Zwei Aufrufer
  // schreiben daraus eine dauerhafte Marke (`guardianAsked`, 2025) und
  // entscheiden am nächsten Start, ob noch einmal gefragt wird; für die zählt
  // nur, was den Neustart sicher übersteht. Die Sonde bekommt den vollen
  // Zustand (`queued_on_shelf`), der Aufrufer die enge Antwort (1889x).
  ok(!angenommen, "…und die ANTWORT an den Aufrufer bleibt streng: nur der Schlüssel-Speicher zählt als abgelegt");
}

// …und die Gegenprobe, die dem Ja seinen Wert gibt: passt es NIRGENDS, bleibt
// das Nein. Gemessen am selben Weg, nur mit einem Stand über dem Brett-Deckel.
{
  clearQueue();
  dropLocal("aregoland_pending_guardian_relays");
  quota = belegung() + 200;
  const zuGross = "y".repeat(LOCAL_SHELF_MAX_CHARS + 1000);
  const wo = placeLocal("aregoland_pending_guardian_relays", zuGross);
  quota = Infinity;
  ok(wo === "nowhere",
     "Gegenprobe: über dem Brett-Deckel fängt auch das Brett nicht mehr — dann heißt das Nein wirklich nein");
  dropLocal("aregoland_pending_guardian_relays");
}

// ── 13) 1885k: der Vorbehalt — der Fremde weicht, das Kind kommt durch ──────
// Ausgangslage ist wieder der Zustand des Befunds: die Warteschlange steht
// dicht unter dem Brett-Deckel, weil viele Fremde angeklopft haben.
{
  beDevice(child, [guardianPhone.deviceId]);
  knowGuardianPhone();
  knowRoster([guardianPhone]);
  clearQueue();
  dropLocal("aregoland_pending_guardian_relays");
  resetGuardianRelayOnlineState();
  attachWs(false);

  // ÜBER die Aufnahme-Grenze für Fremde, aber UNTER dem Brett-Deckel. Genau
  // dazwischen liegt der Vorbehalt, und nur dort misst dieser Fall etwas: läge
  // die Füllung darunter, käme die eigene Meldung auch ohne den Vorbehalt durch
  // und der Halt weiter unten wäre grün, ohne irgendetwas zu halten (gemessen
  // beim Bauen — Mutant „der Vorbehalt gilt auch für das Kind" blieb grün).
  const RESERVE = 32 * 1024;
  const ZIEL = LOCAL_SHELF_MAX_CHARS - RESERVE + 2000;
  const fuellung = [];
  for (let i = 0; i < 400; i++) {
    fuellung.push({
      key: `stranger_request:${i.toString(16).padStart(24, "0")}`,
      payload: { t: "stranger_request", from_device_id: i.toString(16).padStart(24, "0"), kind: "message", at: 1 },
      createdAt: 1, relayId: `r${i}`, deliveredTo: [],
      sealed: ["x".repeat(2900)], sealedFor: [guardianPhone.deviceId],
    });
    if (JSON.stringify(fuellung).length > ZIEL) break;
  }
  ok(JSON.stringify(fuellung).length > LOCAL_SHELF_MAX_CHARS - RESERVE
     && JSON.stringify(fuellung).length < LOCAL_SHELF_MAX_CHARS,
     `Anker: die Füllung liegt zwischen Aufnahme-Grenze und Brett-Deckel (${JSON.stringify(fuellung).length})`);
  localStorage.setItem("aregoland_pending_guardian_relays", JSON.stringify(fuellung));
  const vorher = loadGuardianRelays().length;
  ok(vorher > 100, `Ausgangslage: die Warteschlange steht dicht unter dem Deckel (${vorher} Fremd-Einträge)`);

  // The refusal is proven by a fence, not by the clock: the door logs it, and
  // until it has, a late one could still land after the queue is cleared below.
  clearProbe("guardian");
  setProbeEnabled("guardian", true);
  forwardStrangerRequestToGuardians({
    fromDeviceId: "0d0d0d0d0d0d0d0d0d0d0d0d", fromDisplayName: "Noch einer", kind: "message", preview: "x",
  });
  ok(await until(() => getProbeText("guardian", "").includes("refused_reserve")),
     "…die Tür meldet die Abweisung (refused_reserve)");
  setProbeEnabled("guardian", false);
  const nachFremd = loadGuardianRelays();
  ok(nachFremd.length === vorher, "Eine weitere FREMD-Anfrage wird abgewiesen, statt den Platz zu nehmen");
  ok(!nachFremd.some((i) => i.payload.from_device_id === "0d0d0d0d0d0d0d0d0d0d0d0d"),
     "…sie steht wirklich nicht drin (nicht bloß gezählt)");
  ok(nachFremd.length === vorher, "…und NICHTS Wartendes wurde dafür weggeworfen oder gekappt");

  requestContactApproval({ fromDeviceId: "0e0e0e0e0e0e0e0e0e0e0e0e", fromDisplayName: "X" });
  ok(loadGuardianRelays().some((i) => i.payload.t === "contact_scan_request"),
     "Die EIGENE Meldung des Kindes kommt an derselben Stelle durch — der Weg bleibt offen");

  // Gegenprobe: mit Platz wird genau dieselbe Fremd-Anfrage aufgenommen.
  clearQueue();
  dropLocal("aregoland_pending_guardian_relays");
  forwardStrangerRequestToGuardians({
    fromDeviceId: "0d0d0d0d0d0d0d0d0d0d0d0d", fromDisplayName: "Noch einer", kind: "message", preview: "x",
  });
  await until(() => loadGuardianRelays().some((i) => i.payload.from_device_id === "0d0d0d0d0d0d0d0d0d0d0d0d"));
  ok(loadGuardianRelays().some((i) => i.payload.from_device_id === "0d0d0d0d0d0d0d0d0d0d0d0d"),
     "Gegenprobe: mit Platz geht dieselbe Fremd-Anfrage durch — die Grenze trennt, sie weist nicht alles ab");
}

// ── 12) 1989: „nicht leer" ist nicht „vollständig" ───────────────────────────
// Der Verwalter sagt in seiner UNTERSCHRIEBENEN Quittung, wie viele Geräte sein
// Konto führt. Kennt das Kind weniger, bleibt die Meldung liegen — auch wenn
// jedes ihm bekannte Gerät quittiert hat. Hier steht das Modul allein; gegen den
// echten Server samt Server-Auffächerung an das unbekannte Gerät steht es als
// Fall 11 in `guardian-relay-zustellung.smoke.mjs`.
{
  quota = Infinity;
  beDevice(child, [guardianPhone.deviceId]);
  knowGuardianPhone();
  knowRoster([guardianPhone]);                 // die Liste kennt NUR das Telefon
  clearQueue();
  dropLocal("aregoland_pending_guardian_relays");
  resetGuardianRelayOnlineState();
  attachWs();

  enqueueGuardianRelay(PAYLOAD);
  noteGuardianPresence([guardianPhone.deviceId]);
  await flushGuardianRelayOutbox();
  beDevice(guardianPhone);
  const geoeffnet = await openGuardianRelay(sent[sent.length - 1].sealed);
  const zwei = await ackFrom(guardianPhone, geoeffnet, [guardianPhone, guardianPc]);   // „mein Konto hat 2 Geräte"
  const eins = await ackFrom(guardianPhone, geoeffnet, [guardianPhone]);              // dasselbe Gerät, später
  beDevice(child, [guardianPhone.deviceId]);

  ok(zwei?.devices === 2 && typeof zwei?.devices_signature === "string",
     "12: die Quittung trägt die Konto-Größe in einem EIGENEN, unterschriebenen Abschnitt");
  // Die alte Form bleibt, wie sie war: ein Kind-Gerät mit ÄLTERER App prüft nur
  // `signature`, und zwar über Gerät + Wire-Typ + Kind + Stand, sonst nichts.
  // Genau so wird hier geprüft — der String steht ausgeschrieben da und nicht
  // aus dem Modul geholt, sonst prüfte der Lauf das Modul gegen sich selbst.
  // Hinge die Zahl an dieser Unterschrift, ginge sie bei einem alten Gerät nicht
  // mehr auf: es räumte gar nichts mehr, und dieselbe Meldung ginge bei jedem
  // Anlass erneut raus, bis dieses Gerät aktualisiert wird (**S15**, **P18**).
  ok(await verifyAnyIdentitySignature(
    guardianPhone.publicKeyJwk,
    zwei.signature,
    guardianPhone.deviceId + "guardian_relay_ack" + child.deviceId + String(geoeffnet.relay_id),
  ), "12: die Haupt-Unterschrift deckt genau die alte Form — kein Stichtag für ältere Geräte (S15, P18)");

  // An dem eigenen Abschnitt lässt sich nicht drehen: Zahl größer, Zahl kleiner,
  // Zahl weg (Unterschrift bleibt), Unterschrift weg (Zahl bleibt).
  ok(!(await handleGuardianRelayAck({ ...zwei, devices: 1 })),
     "12: eine kleiner gemachte Zahl macht die Quittung ungültig");
  ok(!(await handleGuardianRelayAck({ ...zwei, devices: 9 })),
     "12: eine größer gemachte Zahl ebenso");
  const ohneZahl = { ...zwei };
  delete ohneZahl.devices;
  ok(!(await handleGuardianRelayAck(ohneZahl)),
     "12: eine herausgenommene Zahl bei stehender Unterschrift auch");
  const ohneUnterschrift = { ...zwei };
  delete ohneUnterschrift.devices_signature;
  ok(!(await handleGuardianRelayAck(ohneUnterschrift)),
     "12: und eine herausgenommene Unterschrift bei stehender Zahl — nichts davon gilt als zugestellt");
  ok(loadGuardianRelays().length === 1 && loadGuardianRelays()[0].deliveredTo.length === 0,
     "12: nach allen vier Verfälschungen wartet die Meldung unverändert");

  ok(await handleGuardianRelayAck(zwei), "12: die echte Quittung geht auf");
  ok(loadGuardianRelays().length === 1
     && loadGuardianRelays()[0].deliveredTo.includes(guardianPhone.deviceId),
     "12: quittiert — und die Meldung bleibt liegen, weil das Kind erst 1 von 2 Geräten kennt");

  // Verliert der Verwalter das zweite Gerät, sagt seine nächste Quittung eine
  // KLEINERE Zahl, und die wartende Meldung wird fertig. Die Zahl wird ersetzt,
  // nicht über die Zeit hochgehalten — sonst läge der Eintrag für immer.
  ok(await handleGuardianRelayAck(eins), "12: die nächste Quittung desselben Geräts sagt 1");
  ok(loadGuardianRelays().length === 0,
     "12: … und damit ist die Meldung fertig — die Zahl wird ersetzt, nicht hochgehalten");

  // Gegenprobe: dieselbe Lage, aber das Kind kennt BEIDE Geräte → die Quittung
  // mit der Zahl 2 räumt sofort. Ohne sie träfe die Regel jede Meldung.
  clearQueue();
  dropLocal("aregoland_pending_guardian_relays");
  resetGuardianRelayOnlineState();
  attachWs();
  await knowRoster([guardianPhone, guardianPc]);
  enqueueGuardianRelay(PAYLOAD);
  noteGuardianPresence([guardianPhone.deviceId, guardianPc.deviceId]);
  await flushGuardianRelayOutbox();
  beDevice(guardianPhone);
  const geoeffnet2 = await openGuardianRelay(sent[sent.length - 1].sealed);
  const zweiA = await ackFrom(guardianPhone, geoeffnet2, [guardianPhone, guardianPc]);
  beDevice(guardianPc);
  const zweiB = await ackFrom(guardianPc, geoeffnet2, [guardianPc, guardianPhone]);
  beDevice(child, [guardianPhone.deviceId]);
  await handleGuardianRelayAck(zweiA);
  ok(loadGuardianRelays().length === 1, "12 (Gegenprobe): nach dem ersten der zwei Geräte liegt sie noch");
  await handleGuardianRelayAck(zweiB);
  ok(loadGuardianRelays().length === 0,
     "12 (Gegenprobe): kennt das Kind beide Geräte, räumt dieselbe Zahl den Eintrag");
}

// ── 13) 1989f: keine Zahl heißt nicht „räumen" ───────────────────────────────
// Der Rückfall „keine Zahl = ältere App, also wie vor 1989" war die Tür des
// vermittelnden Servers: die Quittung reist als offenes JSON, zwei Felder zu
// streichen kostet ihn nichts. Er ist weg. Und die Zahl selbst kommt nicht mehr
// aus der eigenen Konto-Liste allein — die kennt ein frisch gekoppeltes
// Geschwister-Gerät noch nicht.
{
  quota = Infinity;
  const gNeu = await makeDevice();
  const gAlt = await makeDevice();
  function kenneGuardian(g, rosterGeraete = [g]) {
    localStorage.setItem(CONTACTS_KEY, JSON.stringify([
      { deviceId: g.deviceId, displayName: "Mama", publicKeyJwk: g.publicKeyJwk, addedAt: "2026-01-01T00:00:00.000Z" },
    ]));
    localStorage.setItem(ROSTER_KEY, JSON.stringify({
      [g.deviceId]: {
        devices: rosterGeraete.map((d) => ({ deviceId: d.deviceId, publicKeyJwk: d.publicKeyJwk, isMain: false, updatedAt: "2026-01-01T00:00:00.000Z" })),
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    }));
    beDevice(child, [g.deviceId]);
  }
  async function neueMeldung(g) {
    clearQueue();
    dropLocal("aregoland_pending_guardian_relays");
    resetGuardianRelayOnlineState();
    attachWs();
    enqueueGuardianRelay(PAYLOAD);
    noteGuardianPresence([g.deviceId]);
    await flushGuardianRelayOutbox();
    beDevice(g);
    const auf = await openGuardianRelay(sent[sent.length - 1].sealed);
    beDevice(child, [g.deviceId]);
    return auf;
  }

  // 13a) Der Server antwortet nicht auf „welche Geräte hat mein Konto?" — dann
  // nennt die Quittung keine Zahl. Sie gilt trotzdem als Quittung (das Gerät HAT
  // die Meldung), nur geräumt wird nicht.
  kenneGuardian(gNeu);
  const auf13a = await neueMeldung(gNeu);
  const ohneZahl13 = await ackFrom(gNeu, auf13a, [gNeu], []);   // [] = keine brauchbare Antwort
  ok(ohneZahl13.devices === undefined && ohneZahl13.devices_signature === undefined,
     "13a: ohne Grund nennt die Quittung keine Konto-Größe (statt einer geratenen)");
  // 2373c: the MAIN signature alone. Every other forged ack in this run carries
  // a size section, whose own signature fails too — so the main check never
  // stood on its own. Here the ack has no size section and the device has not
  // named a size yet (the 13a path that is accepted), and only the signature is
  // wrong: a foreign device's signature, and a broken one.
  const fremdSig = (await ackFrom(stranger, auf13a, [stranger], [])).signature;
  ok(!(await handleGuardianRelayAck({ ...ohneZahl13, signature: fremdSig })),
     "13a: an ack without size section under a FOREIGN signature is discarded");
  ok(!(await handleGuardianRelayAck({ ...ohneZahl13, signature: ohneZahl13.signature.slice(0, -4) + "AAAA" })),
     "13a: an ack without size section with a broken signature is discarded");
  ok(loadGuardianRelays().length === 1 && !loadGuardianRelays()[0].deliveredTo.includes(gNeu.deviceId),
     "13a: and after both the report is still not delivered to that device");
  ok(await handleGuardianRelayAck(ohneZahl13), "13a: sie gilt trotzdem als Quittung");
  ok(loadGuardianRelays()[0]?.deliveredTo.includes(gNeu.deviceId),
     "13a: das Gerät gilt als beliefert — zurückgehalten wird nur das Räumen (P18)");
  ok(loadGuardianRelays().length === 1,
     "13a: und geräumt wird NICHT (vorher: eine Quittung ohne Zahl räumte wie vor 1989)");

  // 13b) Gegenprobe: derselbe Aufbau, aber der Server antwortet → Zahl da → weg.
  const auf13b = await neueMeldung(gNeu);
  const mitZahl13 = await ackFrom(gNeu, auf13b, [gNeu], [gNeu]);
  ok(mitZahl13.devices === 1, "13b (Gegenprobe): mit Antwort nennt die Quittung die Zahl");
  ok(await handleGuardianRelayAck(mitZahl13), "13b: sie geht auf");
  ok(loadGuardianRelays().length === 0, "13b: … und räumt — die Regel trennt, sie hält nicht alles");

  // 13c) Wer die Zahl schon genannt hat, verstummt nicht von selbst: jetzt ist
  // eine Quittung ohne Abschnitt ein Eingriff auf dem Weg, kein altes Gerät.
  const auf13c = await neueMeldung(gNeu);
  const stumm = await ackFrom(gNeu, auf13c, [gNeu], []);
  ok(!(await handleGuardianRelayAck(stumm)),
     "13c: von einem Gerät, das die Zahl schon genannt hat, zählt eine Quittung ohne sie nicht");
  ok(loadGuardianRelays().length === 1 && loadGuardianRelays()[0].deliveredTo.length === 0,
     "13c: die Meldung wartet unverändert — ein herausgeschnittener Abschnitt gewinnt nichts");

  // 13d) Der offene Rest aus 1989d: die eigene Konto-Liste des quittierenden
  // Geräts ist selbst veraltet. Sie sagt „1", der Server sagt „2" — und die
  // Quittung nennt 2, sonst wäre die Meldung an dieser Stelle wieder weg.
  kenneGuardian(gAlt);
  const auf13d = await neueMeldung(gAlt);
  const veraltet = await ackFrom(gAlt, auf13d, [gAlt], [gAlt, gNeu]);
  ok(veraltet.devices === 2,
     `13d: die Quittung nennt 2, obwohl die eigene Liste des Geräts 1 sagt (genannt: ${veraltet.devices})`);
  ok(await handleGuardianRelayAck(veraltet), "13d: sie geht auf");
  ok(loadGuardianRelays().length === 1,
     "13d: und die Meldung bleibt liegen — das Kind kennt erst 1 von 2 Geräten");

  // 13e) Ein Speicher-Gerät (Nest) im Server-Cluster zählt NICHT mit. Es nimmt
  // keine Umschläge an — der Server fächert gar nicht dorthin auf —, und in der
  // Zahl wäre es ein Gerät, auf das niemand je warten könnte.
  const auf13e = await neueMeldung(gAlt);
  const mitNest = await ackFrom(gAlt, auf13e, [gAlt], [gAlt, { ...gNeu, storage: true }]);
  ok(mitNest.devices === 1,
     `13e: das Speicher-Gerät im Cluster zählt nicht mit (genannt: ${mitNest.devices})`);
  ok(await handleGuardianRelayAck(mitNest) && loadGuardianRelays().length === 0,
     "13e: … und die Meldung ist damit fertig, statt auf ein Gerät zu warten, das nie quittiert");
}

// ── 14) 1989s: was mit einem schon geschriebenen Phantom passiert ───────────
// Zwischen 1989m und 1989s hat ein koppelndes Gerät die GESCANNTE Kennung in
// seine Konto-Liste geschrieben — ein Gerät, das es unter dem Konto nie gibt.
// Wer seitdem gekoppelt hat, hat so eines stehen (**G4**: das sind echte Leute).
// Der Tester hat gemessen, dass EIN App-Start es aus der eigenen Liste räumt
// (der Server nennt die alte Kennung nie). Hier steht die andere Hälfte: was es
// beim KIND anrichtet, solange es steht, und ob das von selbst weggeht.
{
  quota = Infinity;
  const phantom = await makeDevice();
  const echtZweit = await makeDevice();
  localStorage.setItem(CONTACTS_KEY, JSON.stringify([
    { deviceId: guardianPhone.deviceId, displayName: "Mama", publicKeyJwk: guardianPhone.publicKeyJwk, addedAt: "2026-01-01T00:00:00.000Z" },
  ]));
  const teilen = async (geraete, stempel) => {
    const { saveContactRoster } = await import("../src/app/lib/contact-device-rosters.ts");
    // 4456bc: a list with more than the phone counts only proven — the guardian's
    // app signed it, the phantom included (it is HIS stale device).
    const others = geraete.filter((d) => d.deviceId !== guardianPhone.deviceId);
    if (others.length) return proveRoster(guardianPhone, others, stempel);
    return saveContactRoster(guardianPhone.deviceId, {
      _t: "device_roster",
      senderDeviceId: guardianPhone.deviceId,
      devices: geraete.map((d) => ({ deviceId: d.deviceId, publicKeyJwk: d.publicKeyJwk, isMain: false, updatedAt: stempel })),
      updatedAt: stempel,
    });
  };
  const { getContactDevices } = await import("../src/app/lib/contact-device-rosters.ts");

  // Der Stand von vorher: der Verwalter teilt eine Liste MIT dem Phantom.
  localStorage.setItem(ROSTER_KEY, JSON.stringify({}));
  beDevice(child, [guardianPhone.deviceId]);
  await teilen([guardianPhone, phantom], "2026-02-01T00:00:00.000Z");
  ok(getContactDevices(guardianPhone.deviceId).length === 2,
     "14: Ausgangslage — das Kind kennt Telefon UND Phantom");
  clearQueue();
  dropLocal("aregoland_pending_guardian_relays");
  resetGuardianRelayOnlineState();
  attachWs();
  enqueueGuardianRelay(PAYLOAD);
  noteGuardianPresence([guardianPhone.deviceId, phantom.deviceId]);
  await flushGuardianRelayOutbox();
  ok(sent[sent.length - 1]?.sealed?.length === 2,
     `14: das Kind verschließt einen Umschlag auch für das Phantom (${sent[sent.length - 1]?.sealed?.length})`);
  beDevice(guardianPhone);
  const auf14 = await openGuardianRelay(sent[sent.length - 1].sealed);
  const q14 = await ackFrom(guardianPhone, auf14, [guardianPhone, phantom], [guardianPhone, echtZweit]);
  beDevice(child, [guardianPhone.deviceId]);
  await handleGuardianRelayAck(q14);
  ok(loadGuardianRelays().length === 1,
     "14: die Meldung bleibt liegen — das Phantom quittiert nie, und quittieren kann es nicht");

  // Der App-Start des Verwalters räumt das Phantom, er teilt die kleinere Liste.
  // Eine KÜRZERE Liste muss die längere ersetzen können, sonst bliebe das
  // Phantom beim Kind stehen, auch wenn es beim Verwalter längst weg ist.
  await teilen([guardianPhone], "2026-02-02T00:00:00.000Z");
  ok(getContactDevices(guardianPhone.deviceId).length === 1
     && !getContactDevices(guardianPhone.deviceId).some((d) => d.deviceId === phantom.deviceId),
     "14: die kürzere Liste ersetzt die längere — das Phantom ist beim Kind weg");
  await flushGuardianRelayOutbox();
  ok(loadGuardianRelays().length === 1,
     "14: die Meldung liegt weiter — jetzt wartet sie auf das ECHTE zweite Gerät, nicht mehr auf das Phantom");

  // Und sie geht, sobald das echte zweite Gerät bekannt ist und quittiert.
  await teilen([guardianPhone, echtZweit], "2026-02-03T00:00:00.000Z");
  noteGuardianPresence([guardianPhone.deviceId, echtZweit.deviceId]);
  await flushGuardianRelayOutbox();
  beDevice(guardianPhone);
  const auf14b = await openGuardianRelay(sent[sent.length - 1].sealed);
  beDevice(child, [guardianPhone.deviceId]);
  const qA = await ackFrom(guardianPhone, auf14b, [guardianPhone, echtZweit], [guardianPhone, echtZweit]);
  const qB = await ackFrom(echtZweit, auf14b, [echtZweit, guardianPhone], [echtZweit, guardianPhone]);
  beDevice(child, [guardianPhone.deviceId]);
  await handleGuardianRelayAck(qA);
  await handleGuardianRelayAck(qB);
  ok(loadGuardianRelays().length === 0,
     "14: … und mit den Quittungen der beiden ECHTEN Geräte ist sie erledigt — das Phantom hinterlässt keine Spur");
}

// ── 15) 4351a: a sister device of the child delivers what another one wrote ──
{
  const sister = await makeDevice();
  // Device A (the child's phone) writes the report while the guardian is off.
  beDevice(child, [guardianPhone.deviceId]);
  knowGuardianPhone();
  knowRoster([guardianPhone]);
  clearQueue();
  resetGuardianRelayOnlineState();
  attachWs();
  noteGuardianPresence([]);
  enqueueGuardianRelay(PAYLOAD);
  await flushGuardianRelayOutbox();
  const travelled = guardianRelayTravellingState();
  ok(travelled.length === 1 && sent.length === 0, "15: A holds the report, nothing went out");

  // A goes off. The sister B has the same guardians, gets the entry over the device sync.
  clearQueue();
  beDevice(sister, [guardianPhone.deviceId]);
  resetGuardianRelayOnlineState();
  attachWs();
  ok(adoptSiblingGuardianRelay(travelled[0]) === true, "15: B takes the travelled entry in");
  ok(loadGuardianRelays().length === 1 && loadGuardianRelays()[0].relayId === travelled[0].relayId,
     "15: B now holds the same state (same relay id)");
  ok(adoptSiblingGuardianRelay(travelled[0]) === false, "15: the same state again changes nothing");
  ok(adoptSiblingGuardianRelay({ ...travelled[0], relayId: "r-old", createdAt: travelled[0].createdAt - 1 }) === false
     && loadGuardianRelays()[0].relayId === travelled[0].relayId,
     "15: an OLDER state of the same thing does not replace the newer one");
  ok(adoptSiblingGuardianRelay({ ...travelled[0], key: "forged:key", relayId: "r-forged" }) === false
     && loadGuardianRelays().length === 1,
     "15: an entry whose key does not match its payload is refused");

  // The guardian comes online while only B is there: B sends, as itself.
  noteGuardianPresence([guardianPhone.deviceId]);
  await flushGuardianRelayOutbox();
  ok(sent.length === 1 && sent[0]?.type === "guardian_relay", "15: B sends the waiting report");
  beDevice(guardianPhone);
  const opened15 = await openGuardianRelay(sent[0].sealed);
  ok(opened15?.child_id === sister.deviceId && opened15?.relay_id === travelled[0].relayId
     && opened15?.from_display_name === PAYLOAD.from_display_name,
     "15: sealed by B with its OWN child id, the same relay id, the full report");
  const ack15 = await ackFrom(guardianPhone, opened15);
  beDevice(sister, [guardianPhone.deviceId]);
  ok(await handleGuardianRelayAck(ack15), "15: B takes the guardian device's receipt");
  ok(loadGuardianRelays().length === 0, "15: and the report is done on B");

  // Merge: what a sister learned is added, never taken away.
  beDevice(child, [guardianPhone.deviceId]);
  clearQueue();
  ok(adoptSiblingGuardianRelay({ ...travelled[0], deliveredTo: [], wokenFor: [] }) === true, "15: A takes its own state back (fresh store)");
  ok(adoptSiblingGuardianRelay({ ...travelled[0], deliveredTo: ["dev-x"], wokenFor: ["dev-y"] }) === true
     && loadGuardianRelays()[0].deliveredTo.includes("dev-x") && loadGuardianRelays()[0].wokenFor?.includes("dev-y"),
     "15: a sister's receipts and wakes are added to the same state");
  ok(adoptSiblingGuardianRelay({ ...travelled[0], deliveredTo: [] }) === false
     && loadGuardianRelays()[0].deliveredTo.includes("dev-x"),
     "15: a copy that knows fewer receipts takes none away");
  ok(adoptSiblingGuardianRelay({ ...travelled[0], relayId: "r-newer", createdAt: travelled[0].createdAt + 1 }) === true
     && loadGuardianRelays().length === 1 && loadGuardianRelays()[0].relayId === "r-newer"
     && loadGuardianRelays()[0].deliveredTo.length === 0,
     "15: a NEWER state of the same thing replaces it, with its own (empty) receipts");
  ok(guardianRelayTravellingState().every((i) => !("unsealedFor" in i)), "15: what this device could not seal does not travel");
  ok(forgetSiblingGuardianRelay("r-newer") === true && loadGuardianRelays().length === 0, "15: a sister's end removes it here");
  ok(forgetSiblingGuardianRelay("r-newer") === false, "15: an end of something not here changes nothing");
}

// ── 16) 4014t: a queued report asks for a fresh presence snapshot ──────────────
// The child's picture of who is online is as old as its sign-on; a guardian who
// came online later counted as offline for every report queued afterwards, and
// a report that wakes nobody waited for his next sign-on. Queueing now fires
// GUARDIAN_RELAY_QUEUED (the line answers with update_presence) — coalesced, so
// a flood of entries is not a flood of questions.
{
  const { GUARDIAN_RELAY_QUEUED, FRESH_PRESENCE_GAP_MS } = await import("../src/app/lib/guardian-relay-outbox.ts");
  const fired = [];
  const before = globalThis.dispatchEvent;
  globalThis.dispatchEvent = (e) => { if (e?.type === GUARDIAN_RELAY_QUEUED) fired.push(Date.now()); return true; };
  await sleep(FRESH_PRESENCE_GAP_MS + 50); // out of any gap an earlier case opened
  clearQueue();
  enqueueGuardianRelay({ ...PAYLOAD, from_device_id: "fresh-presence-1" });
  ok(fired.length === 1, "16: a queued report asks for a fresh presence snapshot at once");
  for (let i = 0; i < 40; i++) enqueueGuardianRelay({ ...PAYLOAD, from_device_id: `fresh-presence-flood-${i}` });
  ok(fired.length === 1, "16: a flood inside the gap asks no more at once");
  await until(() => fired.length >= 2, FRESH_PRESENCE_GAP_MS + 2000);
  await sleep(FRESH_PRESENCE_GAP_MS + 200);
  ok(fired.length === 2, `16: one trailing question at the end of the gap (${fired.length})`);
  globalThis.dispatchEvent = before;
  clearQueue();
}

console.log(failed === 0 ? "\nAlle Prüfungen bestanden." : `\n${failed} Prüfung(en) fehlgeschlagen.`);
process.exit(failed === 0 ? 0 : 1);
