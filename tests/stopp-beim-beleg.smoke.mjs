// The hold at the first proof (1818, Card 0.81 — P16, P5, P14, S10, A13, A20).
//
// WHAT IT MEASURES. The sender stops sending as soon as ONE device of the
// recipient has given proof; the other devices of the SAME person get it via
// that person's own sync. Saved are the N-1 pair rooms including session
// setup on the sender's device — not bytes on the network: the mirror of the
// receiving device ran anyway, every further device got the text TWICE so far
// and dropped the second at deduplication.
//
// THE ASSURANCES this run holds and nobody else holds:
//
//   1. **The column fits two OTHER columns of the same row.** A "yes" is only
//      allowed where `targets: anchor-fanout` (the target list is ONE person)
//      AND the mirror carries the thing WHOLE (`pot` + `payload: full`). The
//      translator enforces that the column IS THERE; that its yes fits the
//      neighbouring columns is a relation between fields, which it cannot.
//      That is what this section is for.
//   2. **Held back means: nothing nudged, nothing sent, nothing woken — but
//      NOTED.** The last half is the important one: were the app to die in the
//      middle of the hold, the send would still be there (**P16**).
//   3. **With proof the entry goes — in BOTH pots.** Queue AND send history.
//      If one stays, the next flush or the delta rebuilder sends it out after
//      all; the hold would then be no hold but a delay.
//   4. **Without proof it falls back to today's state** — nudge the line, send,
//      wake on failure. No loss, no decision of its own (**S10**).
//   5. **The hold NEVER spans people.** Two anchors, two people: each gets
//      their send; only sibling devices are held. That is the condition
//      without which the hold would be dangerous — with
//      `anchor-only`/`person-devices` it would leave out recipients, not
//      second devices.
//   6. **Without the handles no hold, and no silent yes.** A wire without
//      `awaitSpread` fans out as before, and `heldDeviceIds` stays empty.
//   7. **The second half of the statement is measured, not assumed.** "From
//      here it goes on" is FALSE when the pot is not registered or the person
//      has set "Stays on this device only" — both driven on the real
//      distributor, not on a replica.
//   8. **The ack with a statement only goes to a peer that announced it.**
//      Driven since 2373c: `sendDeliveryAck` and the `msg_ack` receive branch
//      are cut out of the manager and run. An older sender reads
//      `Array.isArray` and would silently drop an object — after that it would
//      never clear its queue entry (**P16**).
//
// Run as:  npx tsx tests/stopp-beim-beleg.smoke.mjs
import { webcrypto } from "node:crypto";
if (!globalThis.crypto) globalThis.crypto = webcrypto;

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
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
const listeners = new Map();
globalThis.addEventListener = (t, fn) => { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(fn); };
globalThis.removeEventListener = (t, fn) => { listeners.get(t)?.delete(fn); };
globalThis.dispatchEvent = (ev) => { for (const fn of listeners.get(ev.type) ?? []) fn(ev); return true; };
if (typeof globalThis.CustomEvent !== "function") {
  globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
}

const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } =
  await import("../src/app/auth/crypto.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");
const { buildMyDeviceRosterMessage, handleIncomingDeviceRoster } =
  await import("../src/app/lib/device-roster-share.ts");
const { clearServerVerbuende } = await import("../src/app/lib/signal/guardian-targets.ts");
const { clearProvenKinship } = await import("../src/app/lib/group-actor-proof.ts");
const tuer = await import("../src/app/lib/delivery-pipeline.ts");
const { DELIVERY_RULES, deliver } = tuer;
const chats = await import("../src/app/lib/chats.ts");
const hist = await import("../src/app/lib/contact-delivery.ts");

let failed = 0;
function ok(cond, msg) { if (!cond) { console.error("FAIL:", msg); failed++; } else console.log("ok:", msg); }

const STAMP = "2026-02-01T00:00:00.000Z";

async function newDevice() {
  const pair = await generateIdentityKeyPair();
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  return { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk };
}

/** Eine ganze Person mit echten Schluesseln — uebernommen aus `delivery-pipeline.smoke.mjs` (**A13**). */
async function buildPerson(deviceCount) {
  const devices = [];
  for (let i = 0; i < deviceCount; i++) devices.push(await newDevice());
  const acct = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  const asDevice = (d, extra = {}) => store.set("aregoland_identity", JSON.stringify({
    deviceId: d.deviceId, publicKeyJwk: d.publicKeyJwk, privateKeyJwk: d.privateKeyJwk,
    keyType: "jwk", createdAt: "2026-01-01T00:00:00.000Z", ...extra,
  }));
  const certs = {};
  store.set("aregoland_account_key", JSON.stringify({ publicKeyJwk: acct.publicKeyJwk, privateKeyJwk: acct.privateKeyJwk, createdAt: "2026-01-01T00:00:00.000Z" }));
  for (const d of [...devices.slice(1), devices[0]]) {
    asDevice(d);
    store.delete("aregoland_account_key_cert");
    certs[d.deviceId] = await ensureAccountKeyCert({ allowTouch: false });
  }
  asDevice(devices[0], { isMainDevice: true });
  const roster = {};
  for (const [i, d] of devices.entries()) {
    roster[d.deviceId] = { deviceId: d.deviceId, publicKeyJwk: d.publicKeyJwk, isMain: i === 0, updatedAt: STAMP, accountKeyCert: certs[d.deviceId] };
  }
  store.set("aregoland_account_devices", JSON.stringify(roster));
  store.set("aregoland_account_devices_share_at", STAMP);
  store.delete("aregoland_account_devices_share_sig");
  return { devices, msg: await buildMyDeviceRosterMessage() };
}

// ── Abschnitt 1: die Spalte gegen die zwei Nachbarspalten ────────────────────
{
  const zeilen = Object.entries(DELIVERY_RULES);
  ok(zeilen.length >= 16, `Vorbedingung: die Tabelle traegt ihre Zeilen (${zeilen.length})`);

  const haltend = zeilen.filter(([, r]) => r.spread.stops === "at-first-filed");
  ok(haltend.length > 0,
     `Vorbedingung: es gibt ueberhaupt eine haltende Zeile (${haltend.map(([k]) => k).join(", ") || "keine"})`);

  const falschAufgeloest = haltend.filter(([, r]) => r.targets.how !== "anchor-fanout");
  ok(falschAufgeloest.length === 0,
     `nur eine Zeile mit EINEM Menschen in der Ziel-Liste haelt (${falschAufgeloest.map(([k]) => k).join(", ") || "keine Ausreisser"})`);

  const ohneVollenSpiegel = haltend.filter(
    ([, r]) => r.mirror.via !== "pot" || r.mirror.payload !== "full");
  ok(ohneVollenSpiegel.length === 0,
     `nur eine Zeile mit eigenem, VOLLEM Spiegel haelt (${ohneVollenSpiegel.map(([k]) => k).join(", ") || "keine Ausreisser"})`);

  // Gegenprobe zur Gegenprobe: es gibt Zeilen, die die Bedingungen NICHT
  // erfuellen — sonst hiessen die zwei Nullen oben nur, dass alle gleich sind.
  const koennteNicht = zeilen.filter(
    ([, r]) => r.targets.how !== "anchor-fanout" || r.mirror.via !== "pot" || r.mirror.payload !== "full");
  ok(koennteNicht.length > 0,
     `Gegenprobe: es gibt Zeilen, die die Bedingungen nicht erfuellen (${koennteNicht.length})`);

  const MIN = 40;
  const ohneSatz = zeilen.filter(([, r]) => r.spread.stops === "never"
    && (typeof r.spread.why !== "string" || r.spread.why.trim().length < MIN));
  ok(ohneSatz.length === 0,
     `jedes Nein traegt einen Satz (${zeilen.length - haltend.length} Neins, ${ohneSatz.map(([k]) => k).join(", ") || "keines leer"})`);

  // Die Datei bleibt beim Fan-out, und das ist eine ENTSCHEIDUNG (Aras, 1801w),
  // kein Rest. Steht als Halt, damit ein spaeteres „das koennte doch auch"
  // nicht still durchrutscht, sondern an dieser Zeile vorbeimuss.
  ok(DELIVERY_RULES.file.spread.stops === "never", "die 1:1-Datei haelt nicht");
  ok(DELIVERY_RULES["group-message"].spread.stops === "never", "die Kreis-Nachricht haelt nicht");
}

// ── Die Personen bauen ───────────────────────────────────────────────────────
store.clear();
const bea = await buildPerson(2);                    // Bea: Handy + PC
const [beaHandy, beaPc] = bea.devices;
store.clear();
const carl = await buildPerson(2);                   // Carl: Handy + PC
const [carlHandy, carlPc] = carl.devices;

clearServerVerbuende();
clearProvenKinship();
store.clear();
const ich = await newDevice();
store.set("aregoland_identity", JSON.stringify({
  deviceId: ich.deviceId, publicKeyJwk: ich.publicKeyJwk, privateKeyJwk: ich.privateKeyJwk,
  keyType: "jwk", createdAt: "2026-01-01T00:00:00.000Z", displayName: "Ich",
}));
store.set("aregoland_contacts", JSON.stringify([
  { deviceId: beaHandy.deviceId, displayName: "Bea", addedAt: "2026-01-01T00:00:00.000Z" },
  { deviceId: carlHandy.deviceId, displayName: "Carl", addedAt: "2026-01-01T00:00:00.000Z" },
]));
ok(await handleIncomingDeviceRoster(beaHandy.deviceId, bea.msg), "Vorbedingung: Beas beglaubigte Liste kommt an");
ok(await handleIncomingDeviceRoster(carlHandy.deviceId, carl.msg), "Vorbedingung: Carls beglaubigte Liste kommt an");

/**
 * Ein Draht, der mitschreibt. `beleg` sagt, was `awaitSpread` antwortet;
 * `nimmt(t)` sagt, welches Ziel die Bytes annimmt.
 */
function draht({ beleg = true, nimmt = () => true, ohneGriffe = false } = {}) {
  const log = { ensure: [], send: [], park: [], unpark: [], wake: [], vergessen: [] };
  const w = {
    ensure: (t) => log.ensure.push(t.deviceId),
    park: (t) => { log.park.push(t.deviceId); chats.savePendingMessage(t.roomId, "m1", "Hallo"); },
    note: (t, phase) => { if (phase === "queued") hist.recordContactSend(t.roomId, "msg", "m1"); },
    send: async (t) => { log.send.push(t.deviceId); return nimmt(t); },
    wake: (t) => { log.wake.push(t.deviceId); },
  };
  if (!ohneGriffe) {
    w.unpark = (t) => {
      log.unpark.push(t.deviceId);
      chats.removePendingMessages(t.roomId, ["m1"]);
      hist.forgetContactSend(t.roomId, "msg", "m1");
      log.vergessen.push(t.deviceId);
    };
    w.awaitSpread = async () => beleg;
  }
  return { w, log };
}

const raum = (a, b) => [a, b].sort().join(":");
const wartet = (peer) => chats.loadPendingMessages(raum(ich.deviceId, peer)).length;
// Was der Delta-Nachlieferer diesem Geraet noch anboete — an der ECHTEN
// Rechnung gemessen, nicht an einem Feld: genau sie ist der zweite Weg, auf dem
// eine zurueckgenommene Sendung doch noch hinausginge.
const nachlieferung = (peer) =>
  hist.buildContactDelta(raum(ich.deviceId, peer), 0).entries.filter((e) => e.domKey === "m1").length;

// ── Abschnitt 2 + 3: der Halt, und was der Beleg wegnimmt ────────────────────
{
  store.set("aregoland_chat_orders_" + raum(ich.deviceId, beaHandy.deviceId), "");
  const { w, log } = draht({ beleg: true });
  const erg = await deliver("message", { fromDeviceId: ich.deviceId, anchors: [beaHandy.deviceId], receiptId: "m1" }, w);

  ok(erg.heldDeviceIds.length === 1 && erg.heldDeviceIds[0] === beaPc.deviceId,
     `Beas PC wird zurueckgehalten (${erg.heldDeviceIds.length})`);
  ok(log.send.length === 1 && log.send[0] === beaHandy.deviceId,
     `gesendet wird NUR an den Anker (${log.send.length}x)`);
  ok(!log.ensure.includes(beaPc.deviceId),
     "die Leitung des zurueckgehaltenen Geraets wird nicht angestossen");
  ok(log.ensure.includes(beaHandy.deviceId),
     "Gegenprobe: die Leitung des Ankers wird sehr wohl angestossen");
  ok(!log.wake.includes(beaPc.deviceId), "das zurueckgehaltene Geraet wird nicht geweckt");
  ok(log.park.includes(beaPc.deviceId), "es ist trotzdem VORGEMERKT (P16)");
  ok(erg.pendingDeviceIds.length === 0,
     `zurueckgehalten ist nicht „nicht erreicht" (${erg.pendingDeviceIds.join(", ") || "leer"})`);

  ok(erg.heldSettled !== null, "Vorbedingung: der Halt ist als offenes Ende ablesbar");
  await erg.heldSettled;

  ok(log.unpark.includes(beaPc.deviceId), "mit Beleg faellt der vorgemerkte Eintrag weg");
  ok(wartet(beaPc.deviceId) === 0, `die Warteschlange des PC ist leer (${wartet(beaPc.deviceId)})`);
  ok(nachlieferung(beaPc.deviceId) === 0,
     `und der Delta-Nachlieferer bietet dem PC nichts mehr an (${nachlieferung(beaPc.deviceId)})`);
  ok(nachlieferung(beaHandy.deviceId) === 1,
     `Gegenprobe: dem Anker bietet er sie weiter an (${nachlieferung(beaHandy.deviceId)})`);
  ok(wartet(beaHandy.deviceId) === 1,
     `Gegenprobe: der Eintrag des ANKERS bleibt bis zu seiner Quittung liegen (${wartet(beaHandy.deviceId)})`);
  ok(log.send.length === 1, `auch nach dem Halt ging nichts an den PC (${log.send.length}x gesendet)`);
}

// ── Abschnitt 4: ohne Beleg der heutige Zustand ──────────────────────────────
{
  chats.clearPendingMessages(raum(ich.deviceId, beaHandy.deviceId));
  chats.clearPendingMessages(raum(ich.deviceId, beaPc.deviceId));
  const { w, log } = draht({ beleg: false, nimmt: (t) => t.deviceId === beaHandy.deviceId });
  const erg = await deliver("message", { fromDeviceId: ich.deviceId, anchors: [beaHandy.deviceId], receiptId: "m1" }, w);
  ok(erg.heldDeviceIds.length === 1, "zuerst wird auch hier zurueckgehalten");
  await erg.heldSettled;
  ok(log.send.includes(beaPc.deviceId), "ohne Beleg geht die Sendung nachtraeglich doch an den PC");
  ok(log.ensure.includes(beaPc.deviceId), "und seine Leitung wird dafuer angestossen");
  ok(log.wake.includes(beaPc.deviceId), "erreicht sie ihn nicht, wird er geweckt");
  ok(log.unpark.length === 0, "und weggenommen wird nichts");
  ok(wartet(beaPc.deviceId) === 1, `seine Sendung liegt weiter da (${wartet(beaPc.deviceId)})`);
}

// ── Abschnitt 5: nie ueber Menschen hinweg ───────────────────────────────────
{
  for (const d of [beaHandy, beaPc, carlHandy, carlPc]) chats.clearPendingMessages(raum(ich.deviceId, d.deviceId));
  // DIE VERFASSUNG IST DER PUNKT, nicht die Zahl: Beas Anker nimmt die Bytes,
  // CARLS NICHT. Nur so trennt sich „je Mensch gehalten" von „alles hinter dem
  // ersten erfolgreichen Anker gehalten" — bei zwei erfolgreichen Ankern sind
  // beide Ergebnisse gleich, und der Lauf saehe den Unterschied nicht.
  const { w, log } = draht({ beleg: true, nimmt: (t) => t.deviceId === beaHandy.deviceId });
  const erg = await deliver(
    "message",
    { fromDeviceId: ich.deviceId, anchors: [beaHandy.deviceId, carlHandy.deviceId], receiptId: "m1" },
    w,
  );
  await erg.heldSettled;
  ok(log.send.includes(beaHandy.deviceId) && log.send.includes(carlHandy.deviceId),
     "BEIDE Menschen bekommen ihre Sendung");
  ok(erg.heldDeviceIds.join(",") === beaPc.deviceId,
     `zurueckgehalten wird allein das Geschwister-Geraet DES belegenden Menschen (${erg.heldDeviceIds.length})`);
  ok(!log.send.includes(beaPc.deviceId), "Gegenprobe: an Beas PC ging nichts");
  ok(log.send.includes(carlPc.deviceId),
     "Carls PC bekommt seine Sendung — sein Anker hat nichts genommen, also haelt ihn niemand zurueck");
  ok(log.wake.includes(carlPc.deviceId) && log.wake.includes(carlHandy.deviceId),
     "und beide Geraete Carls werden geweckt");
}

// ── Abschnitt 6: ohne Griffe kein Halt, und kein stilles Ja ──────────────────
{
  for (const d of [beaHandy, beaPc]) chats.clearPendingMessages(raum(ich.deviceId, d.deviceId));
  const { w, log } = draht({ ohneGriffe: true });
  const erg = await deliver("message", { fromDeviceId: ich.deviceId, anchors: [beaHandy.deviceId], receiptId: "m1" }, w);
  ok(erg.heldDeviceIds.length === 0, "ohne die Griffe wird nichts zurueckgehalten");
  ok(erg.heldSettled === null, "und es bleibt kein offenes Ende stehen");
  ok(log.send.includes(beaPc.deviceId) && log.ensure.includes(beaPc.deviceId),
     "die Tuer faechert auf wie ohne die Spalte");
}

// ── Abschnitt 7: die zweite Haelfte der Aussage, am echten Verteiler ─────────
{
  const spiegel = await import("../src/app/lib/chat-mirror-sync.ts");
  const engine = await import("../src/app/lib/sync-engine.ts");
  const nest = await import("../src/app/lib/nest/nest-placement-sync.ts");
  // 3835m (card 10): the placement map runs in the core's cards module (card 0.134.5).
  await (await import("../src/app/lib/core/app-core.ts")).whenCards();

  ok(spiegel.chatMirrorTravels() === false,
     "ohne angemeldeten Topf geht nichts weiter — und genau das sagt die Quittung dann");
  spiegel.initChatMirrorSync();
  ok(spiegel.chatMirrorTravels() === true,
     "Gegenprobe: angemeldet geht es weiter");

  // „Bleibt nur auf diesem Geraet" — der Mensch hat entschieden, dass hier
  // nichts hinausgeht. Der Absender kann das nicht wissen; die Quittung sagt es.
  nest.initNestPlacementSync();
  nest.setOwnPlacement("people", "only-this");
  ok(engine.potTravels("chat_message") === false,
     "Vorbedingung: der Verteiler drueckt den Topf");
  ok(spiegel.chatMirrorTravels() === false,
     'mit „Bleibt nur auf diesem Geraet" geht der Text NICHT an die eigenen Geraete weiter');
  nest.setOwnPlacement("people", "all");
  ok(spiegel.chatMirrorTravels() === true, "Gegenprobe: zurueckgestellt geht es wieder weiter");
}

// ── Abschnitt 8: die ECHTEN Griffe, nicht die des Laufs ──────────────────────
//
// Die Abschnitte davor fahren die TUER mit einem Draht, den dieser Lauf selbst
// schreibt — sie messen die Politik. Was sie NICHT messen: ob das Feature seine
// zwei Griffe richtig baut. Ein `unpark`, das nur die Warteschlange raeumt und
// die Sende-Historie stehen laesst, kaeme dort nie vor; gemessen waere dann nur
// der Draht des Laufs gegen sich selbst. Darum hier `fanOutText` — der ECHTE
// Aufrufer — gegen einen Manager-Doppelgaenger, der nur die drei Methoden
// kennt, die der Draht wirklich ruft.
{
  const { fanOutText } = await import("../src/app/lib/message-fanout.ts");
  for (const d of [beaHandy, beaPc]) chats.clearPendingMessages(raum(ich.deviceId, d.deviceId));
  hist.clearContactHistory(raum(ich.deviceId, beaHandy.deviceId));
  hist.clearContactHistory(raum(ich.deviceId, beaPc.deviceId));

  const gesendet = [];
  const gefragt = [];
  const manager = {
    ensureFreshConnection: () => {},
    send: async (raum_) => { gesendet.push(raum_); return true; },
    awaitDeliverySpread: async (roomId, msgId) => { gefragt.push(`${roomId}|${msgId}`); return true; },
  };
  const waker = { deviceId: ich.deviceId, publicKeyJwk: ich.publicKeyJwk, signingKey: null };

  const erg = await fanOutText(manager, ich.deviceId, beaHandy.deviceId, "Hallo", "m9", waker);
  ok(gesendet.length === 1, `der echte Draht sendet nur an den Anker (${gesendet.length}x)`);
  ok(gefragt.length === 1 && gefragt[0] === `${raum(ich.deviceId, beaHandy.deviceId)}|m9`,
     `und fragt nach dem Beleg DES ANKERS, auf seine msgId (${gefragt.join(", ")})`);
  ok(erg.delivered === true, "Vorbedingung: die Sendung gilt als zugestellt");

  // Der Halt laeuft daneben; der Absender wartet nicht. Fuer die Messung wird
  // er hier abgewartet — ueber das offene Ende, nicht ueber eine Wartezeit.
  await erg.heldSettled;
  ok(chats.loadPendingMessages(raum(ich.deviceId, beaPc.deviceId)).length === 0,
     "der ECHTE `unpark` raeumt die Warteschlange des zurueckgehaltenen Geraets");
  ok(hist.buildContactDelta(raum(ich.deviceId, beaPc.deviceId), 0).entries.filter((e) => e.domKey === "m9").length === 0,
     "und die Sende-Historie — sonst holte der Delta-Nachlieferer die Nachricht doch noch dorthin");
  ok(chats.loadPendingMessages(raum(ich.deviceId, beaHandy.deviceId)).length === 1,
     "Gegenprobe: beim Anker liegt sie weiter, bis seine Quittung kommt");
}

// ── Section 9: the ack shape, driven ─────────────────────────────────────────
//
// The manager as a whole does not run from here (WebRTC, channels, sessions).
// Its two ack pieces do (2373c): `sendDeliveryAck` and the `msg_ack` receive
// branch are cut out of `p2p-manager.ts` and run against a stand-in `this`
// that records what reaches the wire and what reaches `takeReceipts`. Before,
// this section was a regex over the raw file — a line forcing
// `peerSpreadAckCapable = true` in front of the switch kept the wording and the
// run green, and every older peer would have got an object ack it discards.
{
  const { ts, cut, drive } = await import("./harness/source-reader.mjs");
  const P2P = "src/app/lib/p2p-manager.ts";
  // 4931e/4931f: the ack's shape and both read forms are the core's (`rx_ack.rs`, `rx_in.rs`).
  const { CoreCard, queryCard } = await import("../src/app/lib/core/app-core.ts");
  const core = {
    rxAck: (q, a) => queryCard(CoreCard.App, { rxack: { q, a: JSON.stringify(a) } }),
    rxIn: (q, a) => queryCard(CoreCard.App, { rxin: { q, a: JSON.stringify(a) } }),
  };
  const send = cut(P2P, "sendDeliveryAck");
  ok(!!send.text, "anchor: sendDeliveryAck is found in the manager");
  const sendAck = drive(send.text, core, { strict: true, name: P2P }).value;
  /** One ack as it would leave for a peer with the given capability. */
  const ackFor = async (capable, spreads = true) => {
    const bodies = [];
    const c = { peerSpreadAckCapable: capable, channel: { send: (x) => bodies.push(["wire", x]) } };
    const self = {
      conns: new Map([["r9", c]]),
      // 5984l: the cut way hands its receipt to the manager's plain send (the core's row).
      sendPlain: (await import("../src/app/lib/p2p-manager.ts")).P2PManager.prototype.sendPlain,
      isEncryptionReady: (conn) => conn === c,
      chatMirrorSpreads: async () => spreads,
      encryptForConn: async (_c, body, tag) => { bodies.push([tag, body]); return `enc:${body}`; },
    };
    await sendAck.call(self, "r9", ["m1", "m2"]);
    const plain = bodies.find(([t]) => t === "msg_ack")?.[1];
    return { plain, onWire: bodies.some(([t, x]) => t === "wire" && x === `enc:${plain}`) };
  };
  const neu = await ackFor(true);
  ok(neu.onWire && JSON.stringify(JSON.parse(neu.plain)) === JSON.stringify({ ids: ["m1", "m2"], spreads: true }),
     "counter-probe: a peer that announced the shape gets the ack WITH its statement (the driven path runs)");
  const alt = await ackFor(undefined);
  ok(alt.onWire && alt.plain === JSON.stringify(["m1", "m2"]),
     "an older peer (capability never announced) gets the bare id list, character for character");
  const nein = await ackFor(false);
  ok(nein.onWire && nein.plain === JSON.stringify(["m1", "m2"]),
     "a peer that announced NO capability gets the bare id list as well");

  const branch = cut(P2P, (n) => ts.isIfStatement(n) && n.expression.getText() === "msg.t === 'msg_ack'");
  ok(!!branch.node, "anchor: the msg_ack receive branch is found in the manager");
  const receive = branch.node
    ? drive(`async function (text, c) ${branch.node.thenStatement.getText(branch.sf)}`, core, { strict: true, name: P2P }).value
    : null;
  const taken = async (text) => {
    const got = [];
    await receive?.call({ takeReceipts: async (...a) => { got.push(a); } }, text, { roomId: "r9" });
    return got;
  };
  const altGelesen = await taken(JSON.stringify(["m1"]));
  ok(altGelesen.length === 1 && altGelesen[0][1].join() === "m1" && altGelesen[0][4] === false,
     "the bare id list stays readable and clears — without statement (otherwise an older sender never cleared)");
  const neuGelesen = await taken(JSON.stringify({ ids: ["m1"], spreads: true }));
  ok(neuGelesen.length === 1 && neuGelesen[0][1].join() === "m1" && neuGelesen[0][4] === true,
     "the object ack clears too and carries its statement");
}

console.log(failed === 0 ? "\nALLES GRUEN" : `\n${failed} FEHLER`);
process.exit(failed === 0 ? 0 : 1);
