// Empfangs-Bestätigung zwischen Personen (802 / Card 4.77) — die Buchhaltung der
// 1:1-Kontakt-Leitung: Sende-Historie, Peer-Cursor, „was kam seit X?"-Delta und die
// Drosseln. Rein lokal (localStorage), server-blind.
//
// Sichert ab:
//   • Historie: recordContactSend legt an, forgetContactSend räumt (Quittung),
//     LWW pro Entität (neuester Stand überschreibt), hist.seq bleibt beim Leeren.
//   • Cursor: saveContactPeerSeq NUR monoton aufwärts; unbekannt → null.
//   • Delta-Semantik: since=null → KEIN Voll-Stand (nur Cursor-Bootstrap);
//     Batch-Deckel (DELIVERY_BATCH_MAX); Kappe der Historie (500→400).
//   • Drosseln: 60s/Room für request/answer; 15s Resend-Drossel.
//
// Läuft als:  npx tsx tests/contact-delivery.smoke.mjs   (pnpm test:contact-delivery)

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

// Steuerbare Zeit — seq = max(prev+1, now), Drosseln lesen Date.now(). Für die
// Delta-/Historie-Tests reicht ein fester Wert (seqs steigen dann via prev+1); die
// Drossel-Tests schieben `now` vor.
let now = 1_700_000_000_000;
const realNow = Date.now.bind(Date);
Date.now = () => now;

const {
  recordContactSend, forgetContactSend, clearContactHistory, contactHistMaxSeq,
  loadContactPeerSeq, saveContactPeerSeq,
  buildContactDelta, DELIVERY_BATCH_MAX,
  shouldRequestDeliveryState, shouldAnswerDeliveryState,
  markPacketSent, wasRecentlySent, packetKey,
  resendSpacingMs, RESEND_SPACING_MAX_MS,
} = await import("../src/app/lib/contact-delivery.ts");
// 1831: Der Deckel steht nicht mehr hier, sondern als Spalten-Wert in der
// Zustell-Tabelle — eine Zeile sagt selbst, ob er fuer sie gilt.
const { quietAfterFor, longestDeadlineMs, SEVEN_DAYS_MS } =
  await import("../src/app/lib/delivery-pipeline.ts");

let failed = 0;
function ok(cond, msg) {
  if (!cond) { console.error("FAIL:", msg); failed++; } else console.log("ok:", msg);
}

// 1. Historie: anlegen, im Delta sichtbar, forgetContactSend räumt.
const r1 = "a:b";
const s1 = recordContactSend(r1, "msg", "m1");
ok(s1 > 0, "recordContactSend gibt eine positive Sequenz");
ok(contactHistMaxSeq(r1) === s1, "Höchststand = zuletzt vergebene Sequenz");
ok(buildContactDelta(r1, 0).entries.some((e) => e.kind === "msg" && e.domKey === "m1"),
   "Delta ab 0 enthält den neuen Eintrag");
forgetContactSend(r1, "msg", "m1");
ok(!buildContactDelta(r1, 0).entries.some((e) => e.domKey === "m1"),
   "nach forgetContactSend ist der Eintrag weg");
ok(contactHistMaxSeq(r1) === s1, "hist.seq bleibt nach dem Leeren erhalten (Cursor-Bootstrap)");

// 2. LWW pro Entität: derselbe (kind,domKey) überschreibt, kein Doppel.
const r2 = "c:d";
recordContactSend(r2, "task_list_item_status", "L1:T1");
const s2b = recordContactSend(r2, "task_list_item_status", "L1:T1");
const dupEntries = buildContactDelta(r2, 0).entries.filter((e) => e.domKey === "L1:T1");
ok(dupEntries.length === 1, "LWW: nur EIN Eintrag pro Entität");
ok(dupEntries[0].seq === s2b, "LWW: der neueste Stand (höhere Sequenz) gewinnt");

// 3. Peer-Cursor: nur monoton aufwärts, unbekannt → null.
const r3 = "e:f";
ok(loadContactPeerSeq(r3) === null, "unbekannter Room → Cursor null (frisch)");
saveContactPeerSeq(r3, 100);
ok(loadContactPeerSeq(r3) === 100, "Cursor gesetzt");
saveContactPeerSeq(r3, 50);
ok(loadContactPeerSeq(r3) === 100, "kleinerer Wert wird ignoriert (nur aufwärts)");
saveContactPeerSeq(r3, 200);
ok(loadContactPeerSeq(r3) === 200, "größerer Wert rückt vor");

// 4. Delta-Semantik: since=null → KEIN Voll-Stand (nur Höchststand als Bootstrap).
const r4 = "g:h";
recordContactSend(r4, "msg", "x1");
recordContactSend(r4, "msg", "x2");
const boot = buildContactDelta(r4, null);
ok(boot.entries.length === 0, "since=null: KEIN Verlauf zurück (zwischen Personen wird zugestellt, nicht gespiegelt)");
ok(boot.maxSeq === contactHistMaxSeq(r4), "since=null: maxSeq = Höchststand (Cursor-Bootstrap)");
ok(buildContactDelta(r4, 0).entries.length === 2, "since=0: beide Einträge im Delta");
ok(buildContactDelta(r4, contactHistMaxSeq(r4)).entries.length === 0, "since=Höchststand: nichts Neues");

// 5. Batch-Deckel: mehr als DELIVERY_BATCH_MAX → gedeckelt, maxSeq nur bis zum letzten gelieferten.
const r5 = "i:j";
for (let i = 0; i < DELIVERY_BATCH_MAX + 12; i++) recordContactSend(r5, "msg", "b" + i);
const capped = buildContactDelta(r5, 0);
ok(capped.entries.length === DELIVERY_BATCH_MAX, `Delta gedeckelt auf ${DELIVERY_BATCH_MAX}`);
ok(capped.capped === true, "capped-Flag gesetzt");
ok(capped.maxSeq === capped.entries[capped.entries.length - 1].seq, "maxSeq = Sequenz des letzten gelieferten Eintrags (Rest holt die nächste Anfrage)");
ok(capped.maxSeq < contactHistMaxSeq(r5), "gedeckelter maxSeq liegt unter dem vollen Höchststand");

// 6. Kappe der Historie: über 500 Einträge → auf 400 (die neuesten) gestutzt.
const r6 = "k:l";
for (let i = 0; i < 501; i++) recordContactSend(r6, "msg", "c" + i);
const raw = JSON.parse(localStorage.getItem("aregoland_contact_hist_" + r6));
ok(raw.entries.length === 400, `Kappe: 501 Einträge → auf 400 gestutzt (ist ${raw.entries.length})`);
const seqs = raw.entries.map((e) => e.seq);
ok(Math.min(...seqs) === raw.start, "start = niedrigste noch gehaltene Sequenz nach dem Kappen");
// die ältesten sind gefallen, die neuesten bleiben
ok(raw.entries.some((e) => e.domKey === "c500"), "der jüngste Eintrag bleibt");
ok(!raw.entries.some((e) => e.domKey === "c0"), "der älteste Eintrag ist gefallen");

// 7. Drosseln: 60s/Room für request + answer.
const r7 = "m:n";
ok(shouldRequestDeliveryState(r7) === true, "erste Delta-Anfrage erlaubt");
ok(shouldRequestDeliveryState(r7) === false, "sofortige zweite Anfrage gedrosselt");
now += 61_000;
ok(shouldRequestDeliveryState(r7) === true, "nach 60s wieder erlaubt");
ok(shouldAnswerDeliveryState(r7) === true, "erste Antwort erlaubt (eigene Drossel)");
ok(shouldAnswerDeliveryState(r7) === false, "sofortige zweite Antwort gedrosselt");

// 8. Resend-Drossel: 15s pro Paket.
const pk = packetKey("m:n", "msg", "z1");
ok(wasRecentlySent(pk) === false, "vor markPacketSent nicht kürzlich gesendet");
markPacketSent(pk);
ok(wasRecentlySent(pk) === true, "direkt nach markPacketSent kürzlich gesendet");
now += 16_000;
ok(wasRecentlySent(pk) === false, "nach 15s nicht mehr kürzlich gesendet");

// 8b. 2042: the spacing lets up with every run the line took without a
// receipt — 15 s at 0, doubling, capped at five minutes.
ok(resendSpacingMs(0) === 15_000 && resendSpacingMs() === 15_000, "2042: ohne unquittierten Lauf bleibt es 15 s");
ok(resendSpacingMs(1) === 30_000 && resendSpacingMs(3) === 120_000, "2042: je unquittiertem Lauf doppelt so lang");
ok(resendSpacingMs(7) === RESEND_SPACING_MAX_MS && resendSpacingMs(1e9) === RESEND_SPACING_MAX_MS,
   "2042: gedeckelt bei fünf Minuten, auch bei absurdem Zähler");
ok(resendSpacingMs(-3) === 15_000 && resendSpacingMs(Number.NaN) === 15_000, "2042: kaputter Zähler heißt 0, nicht 0 ms");
// The eight runs of the cap now spread over roughly twenty minutes, not ten.
let spread = 0;
for (let n = 0; n < 7; n++) spread += resendSpacingMs(n);
ok(spread >= 15 * 60_000 && spread <= 30 * 60_000, `2042: die acht Läufe des Deckels verteilen sich auf ${Math.round(spread / 60_000)} min`);
// The mark answers per caller's counter: an entry refused three times is still
// held after 60 s, where a fresh one is already free.
const pk2 = packetKey("m:n", "msg", "z2");
markPacketSent(pk2);
now += 60_000;
ok(wasRecentlySent(pk2, 3) === true, "2042: nach drei unquittierten Läufen nach 60 s noch gedrosselt");
now += 61_000;
ok(wasRecentlySent(pk2, 3) === false, "2042: nach 120 s wieder frei");

// 9. clearContactHistory räumt alles.
const r9 = "o:p";
recordContactSend(r9, "msg", "q1");
clearContactHistory(r9);
ok(contactHistMaxSeq(r9) === 0, "clearContactHistory setzt die Historie zurück");
ok(localStorage.getItem("aregoland_contact_hist_" + r9) === null, "Historie-Schlüssel entfernt");

// 1831: Der Deckel-Wert ist die dokumentierte 8 — jetzt aus der Zeile, nicht
// aus einer Zahl daneben. Und die Zeile ohne Quittungs-Weg traegt ihn NICHT:
// ohne diese Gegenprobe hiesse die 8 nur „irgendwo steht eine 8".
ok(quietAfterFor("message") === 8, "Deckel der Nachricht-Zeile = 8");
// 1758l: bis hierher stand der Kreis-Moment hier — er hat seither eine Quittung.
// 1975: der Familien-Punkt auch. Ohne Deckel steht jetzt nur noch, wer gar nicht
// wartet (`parkAt: "none"`) — ein Anruf hat keinen Eintrag, dessen Durchlaeufe
// man zaehlen koennte.
ok(quietAfterFor("call") === null, "Gegenprobe: eine Zeile, die gar nicht wartet, hat keinen Deckel");
ok(quietAfterFor("family-reward") === 8, "…und der Familien-Punkt traegt ihn seit 1975");

// 1831: Der Delta-Nachlieferer haelt einen Eintrag nur so lange, wie die
// laengste Frist der Tabelle laeuft — er liest aus der Historie, nicht aus den
// Warteschlangen, und war bis dahin die eine Bahn ganz ohne Ende.
ok(longestDeadlineMs() === SEVEN_DAYS_MS, "die laengste Frist der Tabelle sind die sieben Tage");
const rAlt = "alt:neu";
clearContactHistory(rAlt);
recordContactSend(rAlt, "msg", "zu-alt");
now += SEVEN_DAYS_MS + 1;
recordContactSend(rAlt, "msg", "frisch");
const deltaAlt = buildContactDelta(rAlt, 0);
ok(deltaAlt.entries.some((e) => e.domKey === "frisch"), "der frische Eintrag steht im Delta");
ok(!deltaAlt.entries.some((e) => e.domKey === "zu-alt"),
   "der ueber die Frist hinaus alte Eintrag wird nicht mehr nachgeliefert");

Date.now = realNow;
if (failed > 0) { console.error(`\n${failed} FEHLER`); process.exit(1); }
console.log("\nAlle contact-delivery-Smokes grün.");
