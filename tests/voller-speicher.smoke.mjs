// Aufgabe 1445 — Was bei vollem Gerätespeicher NICHT passieren darf.
//
// Gemessen wurde (1445b) dreierlei, jedes still:
//
// 1) VERTEILER: Auf dem vollen Handy nahm der Speicher einen neuen
//    Tagebuch-Eintrag nicht an. Die Oberfläche meldete trotzdem Erfolg, und das
//    Delta an die eigenen Geräte lautete `remove` — der Eintrag verschwand auf
//    dem GESUNDEN Tablet, wo er längst lag. Ursache: der Verteiler las „steht in
//    der Historie, fehlt im Bestand" grundsätzlich als „gelöscht" und erfand
//    dafür notfalls einen Lösch-Zeitpunkt (`Date.now()`).
// 2) WARTESCHLANGE: `hasGuardianDeliveries()` meldete `false`, weil das
//    Einreihen am vollen Speicher scheiterte — die App hielt die Zustellung ans
//    Kind damit für erledigt. Das Gegenteil von **P16**.
// 3) ÜBERNAHME: `applyIncomingDiaryEntry` meldete `true`, obwohl nichts lag —
//    dieses Gerät verbuchte den Eintrag als vorhanden und verteilte ihn weiter.
//
// Gemessen vor dem Eintragen ins Deploy-Gate (nicht geschätzt):
//   * 30 Läufe gegen den heilen Stand -> 30x grün, 0x falsch-rot, langsamster
//     Lauf 1214 ms (nach dem Zubau von 1445ac neu erhoben). Kein Browser, kein
//     Netz, kein Server — nur ein localStorage-Ersatz mit echtem Kontingent.
//     Der Ersatz bildet ausdrücklich ab, dass ein ÜBERSCHREIBEN den alten Wert
//     freigibt (`others` lässt den geschriebenen Schlüssel aus) — ohne das
//     träfe die Merker-Probe aus 1445ac ins Leere.
//   * Gegen kaputte Stände (je eine Reparatur zurückgedreht, danach wieder
//     hergestellt) -> rot bei allen neun: Verteiler erfindet wieder einen
//     Lösch-Zeitpunkt; Verteiler glaubt einem Topf blind; Zustell-Warteschlange
//     schluckt wieder; Raum-Liste läuft nur den localStorage ab; Nachhol-Brett
//     entfernt; `writeLocal` wirft wieder durch; Kind quittiert wieder blind;
//     `isDeviceStorageTight` ignoriert den Schlüssel-Speicher wieder;
//     `measureLocalStore` zählt den Schlüssel nicht mit; ein Erfolg beweist
//     wieder seine volle Größe; unbekannte Vorgröße gilt als neuer Schlüssel;
//     Überschreiben beweist die volle neue Größe.
//   * NICHT gefangen, und zwar absichtlich: `registerJsonArrayPot` gibt sein
//     `write`-Ergebnis nicht mehr weiter. Das ist der zweite von zwei Riegeln —
//     der Ablehnungs-Zähler im Verteiler fängt denselben Fall, darum bleibt der
//     Test grün. Ein handgeschriebenes `applyUpsert` (die Form der meisten der
//     ~45 Töpfe) hat diesen zweiten Riegel NICHT, und genau der wird unten
//     einzeln geprüft.
//
// Lauf:  npx tsx tests/voller-speicher.smoke.mjs

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
  if (!cond) failed++;
};

// ── Browser-Ersatz ──────────────────────────────────────────────────────────
// localStorage mit echtem Kontingent, wie im 800er-Test: `setItem` wirft, sobald
// der Gesamt-Inhalt die Grenze reißt. Eigenbau statt Fremd-Abhängigkeit (**P2**).
let quotaLimit = Infinity;
let getItemWirft = false;
function makeLocalStorage() {
  const t = {};
  return new Proxy(t, {
    get(_, k) {
      if (k === "getItem") return (key) => {
        if (getItemWirft) throw new Error("SecurityError");
        return key in t ? t[key] : null;
      };
      if (k === "setItem") return (key, v) => {
        const others = Object.keys(t).reduce((s, kk) => (kk === key ? s : s + kk.length + t[kk].length), 0);
        if (others + key.length + String(v).length > quotaLimit) {
          const err = new Error("quota");
          err.name = "QuotaExceededError";
          err.code = 22;
          throw err;
        }
        t[key] = String(v);
      };
      if (k === "removeItem") return (key) => { delete t[key]; };
      if (k === "key") return (i) => Object.keys(t)[i] ?? null;
      if (k === "length") return Object.keys(t).length;
      if (k === "clear") return () => { for (const kk of Object.keys(t)) delete t[kk]; };
      return t[k];
    },
  });
}

globalThis.localStorage = makeLocalStorage();
globalThis.window = {
  dispatchEvent: () => true,
  addEventListener: () => {},
  removeEventListener: () => {},
  location: { protocol: "https:", host: "localhost", origin: "https://localhost" },
};
globalThis.Event = class { constructor(type) { this.type = type; } };
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };

const store = await import("../src/app/lib/local-store.ts");
const { writeLocal, readLocal, readLocalList, writeLocalList, listLocalKeys,
        localWriteFailure, localWriteRejections, resetLocalWriteState, dropLocal } = store;

// ── 1) Der ehrliche Schreibweg selbst ───────────────────────────────────────

quotaLimit = Infinity;
ok("mit Platz meldet writeLocal Erfolg", writeLocal("k1", "wert") === true);
ok("und danach ist nichts als kaputt vermerkt", localWriteFailure() === null);

// So eng, dass nur noch Winziges hineinpasst.
quotaLimit = 40;
let threw = false;
let result = null;
try { result = writeLocal("k2", "x".repeat(500)); } catch { threw = true; }
ok("bei vollem Speicher wirft writeLocal NICHT", !threw);
ok("sondern meldet die Ablehnung ehrlich", result === false);
ok("der Schlüssel ist als „voll\" vermerkt", localWriteFailure("k2") === "full");
ok("unbeteiligte Schlüssel sind nicht vermerkt", localWriteFailure("k1") === null);

// Nachhol-Brett: der abgelehnte Stand bleibt lesbar, sonst meldete jede
// Warteschlange fälschlich „leer".
ok("der abgelehnte Stand bleibt über readLocal lesbar", readLocal("k2") === "x".repeat(500));
ok("localStorage selbst hat ihn NICHT", localStorage.getItem("k2") === null);
ok("und listLocalKeys sieht den Schlüssel trotzdem", listLocalKeys("k2").includes("k2"));

// Wird wieder Platz frei, wandert der Nachzügler von selbst hinein.
quotaLimit = Infinity;
writeLocal("k3", "platz da");
ok("nach dem nächsten gelungenen Schreibvorgang liegt er wirklich da",
   localStorage.getItem("k2") === "x".repeat(500));
ok("und der Merker ist wieder weg", localWriteFailure("k2") === null);

// Der Zähler, an dem der Verteiler hängt.
resetLocalWriteState();
dropLocal("k1"); dropLocal("k2"); dropLocal("k3");
const vorher = localWriteRejections();
quotaLimit = Infinity;
writeLocal("z1", "geht");
ok("ein gelungener Schreibvorgang zählt nicht als Ablehnung", localWriteRejections() === vorher);
quotaLimit = 10;
writeLocal("z2", "x".repeat(400));
ok("ein abgelehnter schon", localWriteRejections() === vorher + 1);
quotaLimit = Infinity;
resetLocalWriteState();
localStorage.clear();

// ── 2) Der Verteiler nimmt keinem gesunden Gerät etwas weg ──────────────────
//
// Nachgestellt wird der gemessene Fall: das volle Gerät legt einen NEUEN Eintrag
// an (die Oberfläche meldet Erfolg), und danach wird gefragt, was es seinen
// eigenen Geräten als Delta schicken würde.

const engine = await import("../src/app/lib/sync-engine.ts");
const POT = "test_pot";
const KEY = "aregoland_test_pot";
engine.registerJsonArrayPot({ pot: POT, storageKey: KEY });

const seit = engine.exportChangesSince(null).maxSeq;

// a) Gesundes Gerät: anlegen → das Delta trägt genau diesen Eintrag.
quotaLimit = Infinity;
writeLocalList(KEY, [{ id: "e1", updatedAt: "2026-01-01T00:00:00.000Z" }]);
engine.syncUpsert(POT, { id: "e1", updatedAt: "2026-01-01T00:00:00.000Z" });
let delta = engine.exportChangesSince(seit).changes.filter((c) => c.pot === POT);
ok("mit Platz reist der neue Eintrag als „upsert\"",
   delta.length === 1 && delta[0].id === "e1" && delta[0].op === "upsert");

// b) Echtes Löschen bleibt ein Löschen — sonst wäre die Reparatur eine Regression.
const seit2 = engine.exportChangesSince(null).maxSeq;
writeLocalList(KEY, []);
engine.syncRemove(POT, "e1");
delta = engine.exportChangesSince(seit2).changes.filter((c) => c.pot === POT);
ok("ein echtes Löschen reist weiterhin als „remove\"",
   delta.length === 1 && delta[0].id === "e1" && delta[0].op === "remove");

// c) DER GEMESSENE SCHADEN: volles Gerät, neuer Eintrag.
const seit3 = engine.exportChangesSince(null).maxSeq;
quotaLimit = 400; // knapp genug, dass die Liste mit dem neuen Eintrag nicht mehr hineinpasst
const zuGross = { id: "e2", updatedAt: "2026-02-02T00:00:00.000Z", text: "x".repeat(2000) };
const abgelegt = writeLocalList(KEY, [zuGross]);
ok("(Aufbau) der volle Speicher lehnt das Anlegen wirklich ab", abgelegt === false);
// Genau hier log die App bisher: der Aufrufer verteilt, als läge der Eintrag da.
engine.syncUpsert(POT, zuGross);
delta = engine.exportChangesSince(seit3).changes.filter((c) => c.pot === POT && c.id === "e2");
ok("solange das Nachhol-Brett ihn hält, reist er als „upsert\" statt als „remove\"",
   delta.length === 1 && delta[0].op === "upsert");

// Und danach der eigentliche, DAUERHAFTE Fall: Die App wurde neu gestartet — das
// Nachhol-Brett liegt nur im Arbeitsspeicher und ist damit weg, die Historie
// steht weiter im localStorage. Jetzt fehlt der Eintrag WIRKLICH. Genau hier
// erfand der Verteiler bisher einen Lösch-Zeitpunkt und nahm ihn dem gesunden
// Zweitgerät weg.
quotaLimit = Infinity;
resetLocalWriteState(); // = Neustart: Brett weg, Historie bleibt
ok("(Aufbau) nach dem Neustart fehlt der Eintrag wirklich",
   readLocalList(KEY).every((e) => e.id !== "e2"));
delta = engine.exportChangesSince(seit3).changes.filter((c) => c.pot === POT && c.id === "e2");
ok("ein Eintrag, der nie abgelegt wurde, wird NICHT als „remove\" verteilt",
   !delta.some((c) => c.op === "remove"));


// ── 3) Die Übernahme einer Fern-Änderung lügt nicht ─────────────────────────
localStorage.clear();
resetLocalWriteState();
const seit4 = engine.exportChangesSince(null).maxSeq;
quotaLimit = 300;
const fern = { id: "f1", updatedAt: "2026-03-03T00:00:00.000Z", text: "y".repeat(2000) };
await engine.applySyncState(
  { type: "sync_state", full: false, maxSeq: seit4 + 1, pots: { [POT]: [fern] }, ts: "2026-03-03T00:00:00.000Z" },
  "tablet",
);
quotaLimit = Infinity;
const nachher = engine.exportChangesSince(seit4).changes.filter((c) => c.pot === POT && c.id === "f1");
ok("eine Fern-Änderung, die nicht abgelegt werden konnte, landet nicht in der Historie",
   nachher.length === 0);
ok("und wird schon gar nicht als Löschung weitergereicht",
   !nachher.some((c) => c.op === "remove"));
// Die Gegenprobe: mit Platz muss dieselbe Fern-Änderung sehr wohl ankommen —
// sonst prüfte das oben nur, dass gar nichts mehr funktioniert.
resetLocalWriteState();
localStorage.clear();
const seit5 = engine.exportChangesSince(null).maxSeq;
await engine.applySyncState(
  { type: "sync_state", full: false, maxSeq: seit5 + 1, pots: { [POT]: [fern] }, ts: "2026-03-03T00:00:00.000Z" },
  "tablet",
);
ok("(Gegenprobe) mit Platz wird dieselbe Fern-Änderung übernommen",
   readLocalList(KEY).some((e) => e.id === "f1"));

// d) Die Gegenrichtung: LÖSCHEN auf einem vollen Gerät. Die Lösch-Notiz selbst
// liegt im localStorage — sie scheitert also mit. Trotzdem MUSS die Löschung
// beim Zweitgerät ankommen, sonst wäre die Reparatur oben nur ein Tausch des
// einen Datenverlusts gegen den anderen.
localStorage.clear();
resetLocalWriteState();
quotaLimit = Infinity;
writeLocalList(KEY, [{ id: "d1", updatedAt: "2026-05-05T00:00:00.000Z" }]);
const seitD = engine.exportChangesSince(null).maxSeq;
quotaLimit = 20; // eng genug, dass auch die kleine Lösch-Notiz nicht mehr hineinpasst
writeLocalList(KEY, []);
engine.syncRemove(POT, "d1");
ok("(Aufbau) die Lösch-Notiz selbst kam wirklich nicht in den Speicher",
   localStorage.getItem("aregoland_sync_tombstones") === null);
quotaLimit = Infinity;
resetLocalWriteState(); // = Neustart: auch das Nachhol-Brett ist weg
delta = engine.exportChangesSince(seitD).changes.filter((c) => c.pot === POT && c.id === "d1");
ok("eine Löschung am vollen Speicher reist trotzdem als „remove\"",
   delta.length === 1 && delta[0].op === "remove");

// Der Topf oben ist der bequeme Fall: `registerJsonArrayPot` schreibt selbst und
// weiß seit 1445, ob es geklappt hat. Die meisten der ~45 Töpfe haben ein
// HANDGESCHRIEBENES `applyUpsert` — genau die Form, in der
// `applyIncomingDiaryEntry` gemessen `true` meldete, obwohl nichts lag. Dafür
// gibt es den zweiten Riegel im Verteiler (der Ablehnungs-Zähler), und der wird
// hier geprüft: der Topf lügt absichtlich.
localStorage.clear();
resetLocalWriteState();
const POT_LUEGT = "test_pot_luegt";
const KEY_LUEGT = "aregoland_test_pot_luegt";
engine.registerSyncPot({
  pot: POT_LUEGT,
  idOf: (i) => String(i.id ?? ""),
  updatedAtOf: (i) => String(i.updatedAt ?? ""),
  applyUpsert(item) {
    const all = readLocalList(KEY_LUEGT).filter((e) => e.id !== item.id);
    all.push(item);
    writeLocalList(KEY_LUEGT, all);
    return true;             // <- die Behauptung, um die es geht
  },
  applyRemove: () => false,
  readState: () => readLocalList(KEY_LUEGT),
});

const seit6 = engine.exportChangesSince(null).maxSeq;
quotaLimit = 300;
await engine.applySyncState(
  { type: "sync_state", full: false, maxSeq: seit6 + 1, pots: { [POT_LUEGT]: [fern] }, ts: "2026-03-03T00:00:00.000Z" },
  "tablet",
);
quotaLimit = Infinity;
const gelogen = engine.exportChangesSince(seit6).changes.filter((c) => c.pot === POT_LUEGT);
ok("ein Topf, der „übernommen\" behauptet, kommt damit nicht durch", gelogen.length === 0);

// Gegenprobe: mit Platz muss derselbe Topf sehr wohl durchkommen.
localStorage.clear();
resetLocalWriteState();
const seit7 = engine.exportChangesSince(null).maxSeq;
await engine.applySyncState(
  { type: "sync_state", full: false, maxSeq: seit7 + 1, pots: { [POT_LUEGT]: [fern] }, ts: "2026-03-03T00:00:00.000Z" },
  "tablet",
);
ok("(Gegenprobe) mit Platz kommt er durch",
   engine.exportChangesSince(seit7).changes.some((c) => c.pot === POT_LUEGT && c.op === "upsert"));

// ── 4) Die Warteschlange ans Kind meldet nicht fälschlich „leer" ────────────
localStorage.clear();
resetLocalWriteState();
const outbox = await import("../src/app/lib/guardian-delivery-outbox.ts");

quotaLimit = Infinity;
outbox.enqueueGuardianDelivery("kind-1", "setting:fsk", { type: "child_settings_update" });
ok("mit Platz steht die Zustellung in der Warteschlange", outbox.hasGuardianDeliveries() === true);

localStorage.clear();
resetLocalWriteState();
quotaLimit = 30;
const gehalten = outbox.enqueueGuardianDelivery("kind-1", "setting:fsk", { type: "child_settings_update" });
ok("am vollen Speicher meldet das Einreihen ehrlich `false`", gehalten === false);
ok("die Warteschlange meldet trotzdem NICHT „nichts offen\"", outbox.hasGuardianDeliveries() === true);
ok("und die Zustellung ist noch auffindbar",
   outbox.loadGuardianDeliveries().some((i) => i.childId === "kind-1" && i.key === "setting:fsk"));

// ── 4b) Die QUITTUNG des Kindes ist keine Lüge ──────────────────────────────
//
// Das Kind quittiert dem Verwalter erst nach der Übernahme; mit der Quittung
// löscht der Verwalter die gehaltene Zustellung. Ein „übernommen" nach einem
// abgelehnten Schreibvorgang hieße darum: der Auftrag ist nie angekommen UND
// kommt nie wieder (**P16**) — und hier hängt Kinderschutz dran (**R1**, **R2**).
localStorage.clear();
resetLocalWriteState();
const guardianSettings = await import("../src/app/lib/guardian-settings.ts");

quotaLimit = Infinity;
ok("mit Platz gilt die Verwalter-Einstellung als übernommen",
   guardianSettings.applyGuardianSetting("start_screen", "menschen", "g1").applied === true);

localStorage.clear();
resetLocalWriteState();
quotaLimit = 10;
ok("am vollen Speicher NICHT — die Zustellung bleibt beim Verwalter liegen",
   guardianSettings.applyGuardianSetting("start_screen", "spaces", "g1").applied === false);
quotaLimit = Infinity;

// ── 5) Eine Raum-Warteschlange verliert ihren Raum nicht ────────────────────
localStorage.clear();
resetLocalWriteState();
const pinboard = await import("../src/app/lib/pinboard.ts");
quotaLimit = 60;
const eintrag = { id: "p1", groupId: "g1", updatedAt: "2026-04-04T00:00:00.000Z", text: "z".repeat(400) };
const eingereiht = pinboard.addPinboardPending("raum-1", eintrag);
ok("am vollen Speicher meldet das Einreihen ehrlich `false`", eingereiht === false);
ok("der Raum bleibt in der Zustell-Runde",
   pinboard.listPinboardPendingRooms().includes("raum-1"));
ok("und der wartende Eintrag ist noch da",
   pinboard.loadPinboardPending("raum-1").some((e) => e.id === "p1"));

quotaLimit = Infinity;
localStorage.clear();
resetLocalWriteState();

// ── 6) Die Speicher-Anzeige zaehlt WIRKLICH ab (1445r) ──────────────────────
// Anlass: `navigator.storage.estimate()` sieht den Schluessel-Speicher gar
// nicht. Die Speicher-Seite meldete darum „0 B belegt von 480 MB", waehrend
// nichts mehr hineinging (1445b; in 1445n im echten Browser bestaetigt:
// 243.568 Bytes gemeldet bei 5,2 Mio. Zeichen). Ein Ja der App muss wahr sein
// (**P16**) — also wird gezaehlt, und der Test nagelt fest, dass gezaehlt wird.
localStorage.setItem("aregoland_moments", "m".repeat(5000));
localStorage.setItem("aregoland_diary_entries", "d".repeat(1000));
localStorage.setItem("voellig_fremder_schluessel", "x".repeat(300));

const gemessen = store.measureLocalStore();
const summeSelbst = ["aregoland_moments", "aregoland_diary_entries", "voellig_fremder_schluessel"]
  .reduce((n, k) => n + k.length + localStorage.getItem(k).length, 0);
ok("der Schluessel-Speicher wird abgezaehlt, nicht geschaetzt", gemessen.chars === summeSelbst);
ok("und der groesste Posten steht vorn", gemessen.entries[0].key === "aregoland_moments");

const limit = await import("../src/app/lib/storage-limit.ts");
const aufgeschluesselt = limit.measureKeyStore();
ok("die Aufschluesselung ergibt dieselbe Summe wie die Zaehlung",
   aufgeschluesselt.groups.reduce((n, g) => n + g.chars, 0) === gemessen.chars);
ok("was in keine Gruppe faellt, geht nicht verloren",
   aufgeschluesselt.groups.some((g) => g.labelKey === "settings.storageLimit.groupOther"));
// Der Deckel wird NICHT geraten: solange nichts abgelehnt wurde, ist nichts voll.
ok("ohne abgelehnten Schreibvorgang gilt der Speicher nicht als voll",
   aufgeschluesselt.full === false && limit.isDeviceStorageTight(null, null) === false);

// Und mit einer echten Ablehnung kippt es — gemessen, nicht gerechnet.
quotaLimit = 10;
store.writeLocal("aregoland_pruef_voll", "y".repeat(500));
ok("ein WIRKLICH abgelehnter Schreibvorgang macht den Speicher eng",
   limit.isKeyStoreFull() === true && limit.isDeviceStorageTight(null, null) === true);

quotaLimit = Infinity;
localStorage.clear();
resetLocalWriteState();

// ── 7) Der Hinweis haelt, solange der Grund besteht (1445ac) ────────────────
// Anlass: Ein gelungener Schreibvorgang loeschte JEDEN Merker bis zu seiner
// eigenen Groesse — nach der Annahme „es gingen N Zeichen durch, also sind N
// Zeichen frei". Das gilt nur beim Anlegen eines NEUEN Schluessels. Wird ein
// BESTEHENDER ueberschrieben, gibt der Browser den alten Wert im selben Zug
// frei; noetig ist bloss die Differenz. Ein gleich grosses Ueberschreiben
// braucht also NULL zusaetzlichen Platz, gelingt auch randvoll — und raeumte
// dabei alle Merker weg.
//
// Warum das ausgerechnet den Kinderschutz traf: die Bedingung haengt an der
// Groesse, also fiel der Merker umso leichter, je KLEINER der abgelehnte
// Schreibvorgang war. Klein sind genau die Warteschlangen (Zustellung ans Kind,
// Freigaben, Widerruf). Und ein gleich grosses Ueberschreiben ist kein
// Ausnahmefall: die Abgleich-Historie wird bei jeder Aenderung neu geschrieben.
localStorage.clear();
resetLocalWriteState();
quotaLimit = Infinity;

const GROSS = "aregoland_grosser_bestand";
localStorage.setItem(GROSS, "g".repeat(4000));           // bestehender, grosser Topf
localStorage.setItem("aregoland_ballast", "b".repeat(1000));
quotaLimit = 5100;                                        // ab hier randvoll

const kleineWarteschlange = store.writeLocal("aregoland_q", "x".repeat(200));
ok("die kleine Warteschlange wird abgelehnt", kleineWarteschlange === false);
ok("und der Merker steht", store.localWriteFailure("aregoland_q") === "full");

// Gleich grosses Ueberschreiben des bestehenden Topfes: braucht keinen Platz.
const ueberschrieben = store.writeLocal(GROSS, "h".repeat(4000));
ok("ein gleich grosses Ueberschreiben gelingt auch randvoll", ueberschrieben === true);
ok("der Hinweis steht danach IMMER NOCH", store.localWriteFailure("aregoland_q") === "full");
ok("und app-weit meldet es weiter voll", store.localWriteFailure() === "full");

// Ein KLEINERES Ueberschreiben macht dagegen wirklich Platz — und dann DARF der
// Hinweis weggehen. Die Zusage ist nicht „der Merker bleibt immer", sondern:
// er geht nur weg, wenn der abgelehnte Stand auch WIRKLICH liegt. Genau das
// nagelt diese Probe fest — verdient statt geraten.
store.writeLocal(GROSS, "h".repeat(3000));
const merkerWeg = store.localWriteFailure("aregoland_q") === null;
const wertLiegt = localStorage.getItem("aregoland_q") === "x".repeat(200);
ok("der Hinweis geht nur weg, wenn der Stand wirklich abgelegt ist",
   merkerWeg === wertLiegt);

// Gegenrichtung, die erhalten bleiben MUSS: ist wirklich Platz da, geht er weg.
// Der Beweis ist das Nachhol-Brett — es legt den abgelehnten Stand wirklich ab.
quotaLimit = Infinity;
store.writeLocal("aregoland_ausloeser", "z");
ok("ist wirklich Platz geschaffen, verschwindet der Hinweis",
   store.localWriteFailure("aregoland_q") === null);
ok("und der abgelehnte Stand liegt jetzt WIRKLICH im Speicher",
   localStorage.getItem("aregoland_q") === "x".repeat(200));

// Und ein NEUER Schluessel beweist weiterhin echten Platz (die Absicht der
// Zeile bleibt: der Merker darf nicht an einem Schluessel kleben).
localStorage.clear();
resetLocalWriteState();
quotaLimit = 300;
store.writeLocal("aregoland_klein", "k".repeat(100));     // abgelehnt? nein, passt
quotaLimit = 120;
const abgelehnt2 = store.writeLocal("aregoland_klein2", "m".repeat(100));
ok("(Aufbau) der zweite kleine Schreibvorgang wird abgelehnt", abgelehnt2 === false);
localStorage.clear();
quotaLimit = Infinity;
store.writeLocal("aregoland_ganz_neu", "n".repeat(500));  // NEUER Schluessel, echter Beleg
ok("ein neuer Schluessel beweist weiterhin freien Platz",
   store.localWriteFailure("aregoland_klein2") === null);

// Und wenn sich die alte Groesse gar nicht ermitteln laesst (gesperrter
// Seiten-Speicher), beweist der Erfolg NICHTS — dann bleibt der Merker lieber
// einmal zu lang stehen, als dass der Hinweis zu frueh verschwindet (**P16**).
// Der Speicher bleibt dabei VOLL — sonst raeumte das Nachhol-Brett den Merker
// zu Recht weg und die Probe traefe gar nicht die Rechnung, die sie meint.
localStorage.clear();
resetLocalWriteState();
quotaLimit = Infinity;
const GROSS2 = "aregoland_grosser_bestand2";
localStorage.setItem(GROSS2, "g".repeat(4000));
localStorage.setItem("aregoland_ballast2", "b".repeat(1000));
quotaLimit = 5100;
ok("(Aufbau) der kleine Schreibvorgang wird abgelehnt",
   store.writeLocal("aregoland_q2", "x".repeat(200)) === false);
getItemWirft = true;
const trotzdemGelungen = store.writeLocal(GROSS2, "h".repeat(4000));
getItemWirft = false;
ok("(Aufbau) das gleich grosse Ueberschreiben gelingt", trotzdemGelungen === true);
ok("ohne ermittelbare Vorgroesse wird kein fremder Merker geloescht",
   store.localWriteFailure("aregoland_q2") === "full");

quotaLimit = Infinity;
localStorage.clear();
resetLocalWriteState();

console.log(failed === 0 ? "\nAlles gruen." : `\n${failed} Pruefung(en) rot.`);
process.exit(failed === 0 ? 0 : 1);
