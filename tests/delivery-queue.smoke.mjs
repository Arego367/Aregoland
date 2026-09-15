// Die reisende Zustell-Warteschlange (1817, Card 0.79) — die drei Regeln und
// der Zaehler, jede Zeile mit Gegenprobe.
//
// Was hier bewiesen wird, und warum genau das:
//   1. Die ADRESSE ist das Ziel-Geraet, nicht der Paar-Raum. Ein Raum traegt die
//      eigene Geraete-Kennung; ein Eintrag mit Raum koennte nicht reisen.
//   2. Die KENNUNG reist und wird nie neu gepraegt. Darauf steht die ganze
//      Entscheidung, keine Sperre zu bauen: der Empfaenger entdoppelt auf sie.
//   3. ERKENNUNG VOR ZUSTELLUNG — ein Schwestergeraet stellt nur zu, wenn der
//      Empfaenger es zuordnen kann. Sonst sieht er einen Fremden, keinen Doppel.
//   4. Die BREMSE bremst ein anderes Geraet, nie mich selbst, und laeuft ab.
//   5. Der ZAEHLER verliert beim gleichzeitigen Zustellen keinen Versuch — das
//      ist die Bedingung, unter der der Deckel kontoweit werden durfte.
//
// Laeuft als:  npx tsx tests/delivery-queue.smoke.mjs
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
globalThis.dispatchEvent = () => true;

let failed = 0;
const ok = (c, m) => { if (!c) { console.error("FAIL:", m); failed++; } else console.log("ok:", m); };

const HANDY = "a1a1a1a1a1a1a1a1a1a1a1a1";
const TABLET = "a2a2a2a2a2a2a2a2a2a2a2a2";
const ZIEL = "bbbbbbbbbbbbbbbbbbbbbbbb";
const FREMD = "cccccccccccccccccccccccc";

const alsGeraet = (id) =>
  localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: id, keyType: "jwk" }));

alsGeraet(HANDY);
const q = await import("../src/app/lib/delivery-queue.ts");
const chats = await import("../src/app/lib/chats.ts");

// ── 1) Die Adresse ist das Ziel-Geraet ──────────────────────────────────────
const raumHandy = [HANDY, ZIEL].sort().join(":");
const raumTablet = [TABLET, ZIEL].sort().join(":");
ok(raumHandy !== raumTablet, `Vorbedingung: die zwei Geraete haben verschiedene Raeume zum SELBEN Menschen (${raumHandy.slice(0,10)}… / ${raumTablet.slice(0,10)}…)`);

ok(chats.savePendingMessage(raumHandy, "m-1", "Hallo") === true, "1a: das Handy merkt eine Nachricht vor");
ok(chats.loadPendingMessages(raumHandy).length === 1, "1b: … und findet sie unter SEINEM Raum");

alsGeraet(TABLET);
const amTablet = chats.loadPendingMessages(raumTablet);
ok(amTablet.length === 1 && amTablet[0].msgId === "m-1",
   "1c: DAS TABLET FINDET SIE UNTER SEINEM EIGENEN RAUM — der Eintrag traegt das Ziel-Geraet, nicht den Raum");
ok(chats.loadPendingMessages(raumHandy).length === 0,
   "1d Gegenprobe: unter dem FREMDEN Raum findet das Tablet nichts (der Raum ist keine Adresse)");
alsGeraet(HANDY);

// ── 2) Die Kennung reist unveraendert ───────────────────────────────────────
const auftrag = q.loadOrders(ZIEL)[0];
ok(auftrag.receipt === "m-1", "2a: der Auftrag traegt die Quittungs-Kennung, unter der gesendet wurde");
ok(auftrag.id === q.orderId(ZIEL, "m-1"), "2b: seine Kennung im Topf ist auf jedem Geraet dieselbe (Ziel + Quittung)");
chats.savePendingMessage(raumHandy, "m-1", "Hallo nochmal");
ok(q.loadOrders(ZIEL).filter((o) => o.receipt === "m-1").length === 1,
   "2c: ein zweites Vormerken derselben Kennung legt KEIN Doppel an");
ok(q.loadOrders(ZIEL)[0].order.text === "Hallo",
   "2d Gegenprobe: … und ruehrt den stehenden Eintrag nicht an (sonst liefe der Deckel nie ab)");

// ── 3) Erkennung vor Zustellung ─────────────────────────────────────────────
ok(q.mayIDeliver(auftrag) === true, "3a: das Geraet, das den Auftrag angelegt hat, darf zustellen (genau wie heute)");
alsGeraet(TABLET);
ok(q.mayIDeliver(auftrag) === false,
   "3b: DAS SCHWESTERGERAET DARF NICHT — der Empfaenger kann es nicht zuordnen und saehe einen Fremden");
alsGeraet(HANDY);
q.noteIntroduced(ZIEL);   // nur das bekannte Geraet kann die Liste hinbringen
alsGeraet(TABLET);
ok(q.mayIDeliver(auftrag) === true,
   "3c: nachdem das bekannte Geraet die beglaubigte Konto-Liste hingebracht hat, darf es");
ok(q.mayIDeliver({ ...auftrag, target: FREMD }) === false,
   "3d Gegenprobe: fuer einen ANDEREN Empfaenger gilt die Vorstellung nicht");
ok(q.mayIDeliver({ ...auftrag, kind: "group-message" }) === false,
   "3e: der KREIS-Text reist noch nicht — sein Eintrag liegt hier, uebernehmen darf ihn keiner (1758 laeuft)");
alsGeraet(HANDY);
ok(q.mayIDeliver({ ...auftrag, kind: "group-message" }) === true,
   "3f Gegenprobe: sein eigenes Geraet stellt ihn unveraendert zu — also genau wie heute, nicht weniger");

// ── 4) Die Bremse ───────────────────────────────────────────────────────────
const jetzt = Date.parse("2026-09-15T12:00:00.000Z");
const frisch = { ...auftrag, triedBy: { [TABLET]: new Date(jetzt - 10_000).toISOString() } };
const alt = { ...auftrag, triedBy: { [TABLET]: new Date(jetzt - q.BRAKE_MS - 1_000).toISOString() } };
const nurIch = { ...auftrag, triedBy: { [HANDY]: new Date(jetzt - 10_000).toISOString() } };
ok(q.mayTryNow(frisch, jetzt) === false, "4a: ein frischer Versuch des anderen Geraets bremst mich");
ok(q.mayTryNow(alt, jetzt) === true, `4b: nach ${q.BRAKE_MS / 1000}s bremst er nicht mehr — die Bremse loest, sie sperrt nicht`);
ok(q.mayTryNow(nurIch, jetzt) === true, "4c Gegenprobe: MEIN eigener Versuch bremst mich nie (dafuer ist die oertliche Drossel da)");
ok(q.mayTryNow({ ...auftrag, triedBy: {} }, jetzt) === true, "4d Gegenprobe: ohne jeden Versuch faengt jeder an");

// ── 5) Der Zaehler verliert keinen Versuch ──────────────────────────────────
alsGeraet(HANDY);
ok(chats.bumpPendingMessageAttempts(raumHandy, "m-1") === 1, "5a: das Handy zaehlt seinen ersten Versuch");
ok(chats.bumpPendingMessageAttempts(raumHandy, "m-1") === 2, "5b: … und seinen zweiten");

// Das Tablet hat inzwischen SELBST zweimal zugestellt und schickt seinen Stand
// herueber — mit einem AELTEREN Zeitstempel, also dem Fall, in dem reines
// Last-Write-Wins den fremden Zaehler wegwerfen wuerde.
const vomTablet = {
  ...q.loadOrders(ZIEL)[0],
  updatedAt: "2020-01-01T00:00:00.000Z",
  attemptsBy: { [TABLET]: 2 },
  triedBy: { [TABLET]: "2020-01-01T00:00:00.000Z" },
};
q.deliveryOrderPot.applyUpsert(vomTablet, { live: true });
const nachMerge = q.loadOrders(ZIEL)[0];
ok(q.attemptsOf(nachMerge) === 4,
   `5c: NACH DEM ZUSAMMENFUEHREN stehen alle vier Versuche da (2 + 2 = ${q.attemptsOf(nachMerge)}) — kein Versuch faellt weg`);
ok(nachMerge.attemptsBy[HANDY] === 2 && nachMerge.attemptsBy[TABLET] === 2,
   "5d: … und zwar je Geraet in seinem eigenen Fach (darum kann keines das andere ueberschreiben)");
ok(nachMerge.order.text === "Hallo",
   "5e Gegenprobe: der aeltere Stand hat den Inhalt NICHT zurueckgedreht — nur die Zaehler fuehren zusammen, der Rest bleibt LWW");

// Und die Gegenrichtung: derselbe Merge, wenn der fremde Stand der NEUERE ist.
const neuerVomTablet = {
  ...q.loadOrders(ZIEL)[0],
  updatedAt: "2099-01-01T00:00:00.000Z",
  order: { ...q.loadOrders(ZIEL)[0].order, text: "Neuer Text" },
  attemptsBy: { [TABLET]: 3 },
};
q.deliveryOrderPot.applyUpsert(neuerVomTablet, { live: true });
const nachMerge2 = q.loadOrders(ZIEL)[0];
ok(q.attemptsOf(nachMerge2) === 5, `5f Gegenrichtung: der neuere Stand fuehrt genauso zusammen (2 + 3 = ${q.attemptsOf(nachMerge2)})`);
ok(nachMerge2.order.text === "Neuer Text", "5g: … und setzt den Inhalt, weil er wirklich neuer ist");

// ── 6) Die Quittung raeumt ueberall ─────────────────────────────────────────
const weg = chats.removePendingMessages(raumHandy, ["m-1"]);
ok(weg.length === 1 && weg[0].msgId === "m-1", "6a: die Quittung nimmt den Eintrag weg und sagt, wozu er gehoerte");
ok(q.loadOrders(ZIEL).length === 0, "6b: … und er ist aus dem Topf heraus (die Loesch-Notiz traegt das auf jedes Geraet)");
alsGeraet(TABLET);
ok(chats.loadPendingMessages(raumTablet).length === 0, "6c: auf dem Schwestergeraet liegt danach ebenfalls nichts mehr");
alsGeraet(HANDY);

// ── 7) Nichts wird still verschluckt ────────────────────────────────────────
ok(chats.savePendingMessage("kein-paar-raum", "m-2", "x") === false,
   "7: ein Raum ohne Ziel merkt NICHTS vor — und sagt es, statt ein stilles Ja zu hinterlassen (P16)");

console.log(failed ? `\n${failed} Fehler` : "\nAlle Pruefungen gruen");
process.exit(failed ? 1 : 0);
