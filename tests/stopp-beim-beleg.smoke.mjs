// Der Halt beim ersten Beleg (1818, Card 0.81 — P16, P5, P14, S10, A13, A20).
//
// WAS ER MISST. Der Absender hoert auf zu senden, sobald EIN Geraet des
// Empfaengers belegt hat; die uebrigen Geraete DESSELBEN Menschen bekommen es
// ueber dessen eigenen Abgleich. Gespart sind damit die N-1 Paar-Raeume samt
// Sitzungs-Aufbau am Geraet des Absenders — nicht Bytes im Netz: der Spiegel des
// empfangenden Geraets lief ohnehin, jedes weitere Geraet bekam den Text bisher
// ZWEIMAL und warf das zweite an der Entdopplung weg.
//
// DIE ZUSICHERUNGEN, die dieser Lauf haelt und die sonst niemand haelt:
//
//   1. **Die Spalte passt zu zwei ANDEREN Spalten derselben Zeile.** Ein „ja"
//      ist nur zulaessig, wo `targets: anchor-fanout` (die Ziel-Liste ist EIN
//      Mensch) UND der Spiegel die Sache GANZ traegt (`pot` + `payload: full`).
//      Der Uebersetzer erzwingt, dass die Spalte DASTEHT; dass ihr Ja zu den
//      Nachbarspalten passt, ist eine Beziehung zwischen Feldern und kann er
//      nicht. Genau dafuer steht dieser Abschnitt.
//   2. **Zurueckgehalten heisst: nichts angestossen, nichts gesendet, nichts
//      geweckt — aber VORGEMERKT.** Die letzte Haelfte ist die wichtige: stuerbe
//      die App mitten im Halt, laege die Sendung noch da (**P16**).
//   3. **Mit Beleg faellt der Eintrag weg — und zwar in BEIDEN Toepfen.**
//      Warteschlange UND Sende-Historie. Bleibt einer stehen, schickt ihn der
//      naechste Flush bzw. der Delta-Nachlieferer doch noch hinaus; der Halt
//      waere dann kein Halt, sondern eine Verzoegerung.
//   4. **Ohne Beleg faellt er auf den heutigen Zustand zurueck** — Leitung
//      anstossen, senden, bei Fehlschlag wecken. Kein Verlust, keine eigene
//      Entscheidung (**S10**).
//   5. **Der Halt geht NIE ueber Menschen hinweg.** Zwei Anker, zwei Menschen:
//      jeder bekommt seine Sendung; gehalten werden nur Geschwister-Geraete.
//      Das ist die Bedingung, ohne die der Halt gefaehrlich waere — bei
//      `anchor-only`/`person-devices` liesse er Empfaenger aus, nicht
//      Zweitgeraete.
//   6. **Ohne die Griffe kein Halt, und kein stilles Ja.** Ein Draht ohne
//      `awaitSpread` faechert auf wie bisher, und `heldDeviceIds` bleibt leer.
//   7. **Die zweite Haelfte der Aussage ist gemessen, nicht angenommen.** „Von
//      hier geht es weiter" ist FALSCH, wenn der Topf nicht angemeldet ist oder
//      der Mensch „Bleibt nur auf diesem Geraet" gesetzt hat — beides am echten
//      Verteiler gefahren, nicht am Nachbau.
//   8. **Die Quittung mit Aussage geht nur an eine Gegenseite, die sie angesagt
//      hat** (Quelltext-Halt: der Manager ist von hier nicht fahrbar). Ein
//      aelterer Absender liest `Array.isArray` und verwuerfe ein Objekt still —
//      danach raeumte er seinen Warteschlangen-Eintrag nie (**P16**).
//
// Laeuft als:  npx tsx tests/stopp-beim-beleg.smoke.mjs
import { webcrypto } from "node:crypto";
import { readFileSync } from "node:fs";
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

// ── Abschnitt 9: Quelltext-Halt an der Quittung ──────────────────────────────
//
// Der Manager ist von hier nicht fahrbar (WebRTC, Kanaele, Sitzungen) — darum
// zwei Halte am Quelltext, dieselbe Form wie in `kreis-haltbarkeit.smoke.mjs`
// (**A13**). Gelesen mit `readFileSync`, NICHT mit einer baumweiten Suche: ein
// NUL-Byte macht eine `.ts`-Datei fuer ripgrep zur Binaerdatei (Card 0.56).
{
  const src = readFileSync(new URL("../src/app/lib/p2p-manager.ts", import.meta.url), "utf8");
  const ack = src.slice(src.indexOf("private async sendDeliveryAck"));
  const rumpf = ack.slice(0, ack.indexOf("\n  }"));
  ok(/peerSpreadAckCapable === true/.test(rumpf) && /JSON\.stringify\(msgIds\)/.test(rumpf),
     "die Quittung traegt ihre Aussage nur gegen eine Gegenseite, die sie angesagt hat");
  const empfang = src.slice(src.indexOf("msg.t === 'msg_ack'"));
  ok(/Array\.isArray\(roh\)/.test(empfang.slice(0, 1200)),
     "und die blanke Kennungs-Liste bleibt lesbar — sonst raeumte ein aelterer Absender nie");
}

console.log(failed === 0 ? "\nALLES GRUEN" : `\n${failed} FEHLER`);
process.exit(failed === 0 ? 0 : 1);
