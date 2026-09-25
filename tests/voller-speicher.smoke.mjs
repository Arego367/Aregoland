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
// Seit 1409 steht hier auch die zweite Hälfte derselben Bruchart: die Stelle
// meldet Erfolg, kündigt etwas an oder verbucht eine Fern-Änderung als
// übernommen, obwohl nichts liegt. Und der Fall, in dem der SICHERE Zustand
// hätte stehen müssen und der freiere stehen blieb (Alters-Stufe, Wert-Stempel,
// Neuverbinden-Wahl).
//
// Gemessen vor dem Eintragen ins Deploy-Gate (nicht geschätzt):
//   * 30 Läufe gegen den heilen Stand -> 30x grün, 0x falsch-rot, langsamster
//     Lauf 1717 ms (nach dem Zubau von 1409z neu erhoben). Kein Browser, kein
//     Netz, kein Server — nur ein localStorage-Ersatz mit echtem Kontingent.
//     Der Ersatz bildet ausdrücklich ab, dass ein ÜBERSCHREIBEN den alten Wert
//     freigibt (`others` lässt den geschriebenen Schlüssel aus) — ohne das
//     träfe die Merker-Probe aus 1445ac ins Leere.
//   * Gegen kaputte Stände (je eine Reparatur zurückgedreht, danach wieder
//     hergestellt) -> rot bei allen zwoelf aus 1445: Verteiler erfindet wieder
//     einen Lösch-Zeitpunkt; Verteiler glaubt einem Topf blind;
//     Zustell-Warteschlange schluckt wieder; Raum-Liste läuft nur den
//     localStorage ab; Nachhol-Brett entfernt; `writeLocal` wirft wieder durch;
//     Kind quittiert wieder blind; `isDeviceStorageTight` ignoriert den
//     Schlüssel-Speicher wieder; `measureLocalStore` zählt den Schlüssel nicht
//     mit; ein Erfolg beweist wieder seine volle Größe; unbekannte Vorgröße
//     gilt als neuer Schlüssel; Überschreiben beweist die volle neue Größe.
//   * Und rot bei allen elf aus 1409, je 3 von 3 Läufen: FSK-Rücksperre nimmt
//     den lockereren Satz nicht mehr weg; Wert-Topf sendet ohne Stempel;
//     Wert-Topf lässt sich vom älteren Fern-Stand überschreiben; `readValueAt`
//     liest wieder am Nachhol-Brett vorbei; Einkauf kündigt ohne Ablage an;
//     Taschengeld-Buchung gilt als getätigt; Tagebuch-Eintrag gilt als
//     gespeichert; Neuverbinden-Phase springt ohne Wahl auf „chosen";
//     Welt-Filter gilt als übernommen; Verwalter-Freigabe ohne Replay-Merker
//     zugelassen; Einmal-Teil gilt als eingelöst.
//   * Und zwei aus 1409z, je 3 von 3 Läufen rot: der Anker-Satz und die
//     Konto-Geräte-Liste wieder über das Nachhol-Brett gelesen. Beide sind eine
//     ERLAUBNIS, keine Warteschlange — ein Satz, den der Speicher nicht
//     angenommen hat, darf nichts freischalten. Der Lese-Riegel
//     (`lese-seite.smoke.mjs`) fängt genau diese zwei NICHT: er sortiert nach
//     „hat einen Topf am Verteiler", und das ist hier nicht die Frage.
//   * Der Satz „`registerJsonArrayPot` gibt sein `write`-Ergebnis nicht weiter"
//     stand hier bis 1409b und stimmt nicht mehr: der Helfer prueft es seit 1445
//     in BEIDEN Zweigen (`sync-engine.ts`, `applyUpsert`/`applyRemove`). Was der
//     Lauf nicht unterscheiden kann, ist WELCHER der beiden Riegel greift — der
//     des Helfers oder der Ablehnungs-Zaehler im Verteiler. Darum steht unten ein
//     Topf, der absichtlich luegt: der hat den ersten Riegel nicht, und nur der
//     zweite kann ihn fangen.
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
      // Anything else goes red, not empty — a missing method answered
      // `undefined` once and hid a whole sweep (2118).
      throw new Error(`localStorage stand-in has no ${String(k)}`);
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
const { writeLocal, placeLocal, readLocal, readLocalList, writeLocalList, listLocalKeys,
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

// 1889x: „nicht im Schlüssel-Speicher" und „nirgends" sind zwei Antworten, und
// nur die zweite entscheidet, ob eine Sache als geschehen gilt (**P16**). Wer
// beides in ein `false` wirft, sagt einem Menschen „nicht gespeichert", während
// sein Gerät den Wert längst führt.
ok("placeLocal sagt bei Platz „stored“", placeLocal("pb1", "klein") === "stored");
quotaLimit = 40;
ok("… bei Ablehnung mit Brett „shelved“", placeLocal("pb2", "y".repeat(500)) === "shelved");
ok("… und der Wert ist dann wirklich da", readLocal("pb2") === "y".repeat(500));
ok("… bei Ablehnung OHNE Brett „nowhere“ (zu groß fürs Brett)",
   placeLocal("pb3", "z".repeat(600 * 1024)) === "nowhere");
ok("… und dann ist er wirklich nirgends", readLocal("pb3") === null);
ok("writeLocal bleibt die enge Frage: im Schlüssel-Speicher liegt nichts davon",
   localStorage.getItem("pb2") === null && localStorage.getItem("pb3") === null);
quotaLimit = Infinity;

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

// ── 8) Die Alters-Stufe faellt auch bei vollem Speicher (1409c, R1/P1) ─────
//
// Gemessen in 1409l: Verliert ein Kind seinen Verwalter, setzt
// `relockAfterGuardianLoss` ueber `saveFsk` auf Stufe 0 zurueck. 1445 hatte dort
// `localStorage.setItem` durch `writeLocal` ersetzt — der Wurf war weg, ein
// Rueckgabewert kam nicht dazu. Bei vollem Speicher meldete die Funktion
// „zurueckgesetzt", feuerte das Ereignis mit Stufe 0, und der naechste
// `loadFsk()` lieferte wieder Stufe 16. Es blieb der FREIERE Zustand stehen.
//
// Der Ausloeser ist ein EREIGNIS (die geloeste Verknuepfung), kein Start-Schritt
// — ein verpasster Schreibvorgang wird also nicht von selbst nachgeholt. Darum
// wird hier auch der Neustart mitgeprueft.
//
// 1714gs: Der Aufbau stand auf Stufe 16 und steht jetzt auf 6. Nicht weil der
// Fall sich geaendert haette — gemessen wird unveraendert der VOLLE SPEICHER —,
// sondern weil die Ruecksperre seit 1714gs stehen laesst, was der Verwalter gar
// nicht mehr haelt (ab FSK 12, `isGuardianFskLocked`; dieselbe Grenze wie im
// Server). Eine 16 fiele hier also gar nicht mehr, und der Aufbau haette nichts
// mehr zum Wegnehmen. Die 6 ist das, was der Verwalter wirklich haelt, und damit
// der Fall, um den es 1409l ging. Wer die Zahl wieder auf 16 dreht, bekommt
// diesen Abschnitt rot — und zwar aus dem falschen Grund.
//
// Historisch stand hier 16, weil 1409l genau daran gemessen wurde; die Zahl
// selbst trug den Fall nie.
localStorage.clear();
resetLocalWriteState();
quotaLimit = Infinity;
const fskMod = await import("../src/app/auth/fsk.ts");

// Aufbau: ein Kind auf Stufe 6, vom Verwalter gesetzt (siehe oben, warum 6).
fskMod.saveFsk({ level: 6, verified: true, verifiedAt: "2026-01-01T00:00:00.000Z", method: "parent" });
ok("(Aufbau) das Kind steht auf Stufe 6", fskMod.loadFsk()?.level === 6);

// Jetzt ist der Speicher so voll, dass auch der KLEINE Stufe-0-Satz nicht mehr
// hineinpasst — der Ballast allein fuellt ihn schon fast. Wichtig: der Ballast
// geht nicht weg, wenn der FSK-Satz weicht, sonst waere der Aufbau selbst die
// Entwarnung. Und der Satz muss WIRKLICH nicht mehr passen, nicht nur ein
// fremder Schluessel daneben: `setItem` auf einen vorhandenen Schluessel
// ERSETZT, ein kleinerer Satz ginge dort sonst immer noch hinein.
localStorage.setItem("ballast", "b".repeat(2000));
quotaLimit = "ballast".length + 2000 + 20;
const abgelehnt = writeLocal("aregoland_fsk", JSON.stringify({ level: 0, verified: false, verifiedAt: null, method: null }));
ok("(Aufbau) der Speicher lehnt den Stufe-0-Satz wirklich ab", abgelehnt === false);
ok("(Aufbau) und die alte Stufe 6 liegt noch da", fskMod.loadFsk()?.level === 6);

const zurueck = fskMod.relockAfterGuardianLoss();
ok("die Rueck-Sperre meldet, dass sie gegriffen hat", zurueck === true);
ok("SICHERE SEITE: das Kind steht danach nicht mehr auf Stufe 6",
   (fskMod.loadFsk()?.level ?? 0) === 0 && fskMod.loadFsk()?.verified !== true);

// Und der Neustart — das Nachhol-Brett lebt nur in der Sitzung, der lockerere
// Satz laege sonst wieder da. Genau der Fall, den `dropLocal` abfaengt.
resetLocalWriteState(); // = Neustart: Brett weg, localStorage bleibt
ok("auch nach einem Neustart bei weiter vollem Speicher steht die alte Stufe nicht wieder da",
   (fskMod.loadFsk()?.level ?? 0) === 0 && fskMod.loadFsk()?.verified !== true);

// Gegenprobe 1: mit Platz muss dieselbe Ruecksperre normal durchlaufen — sonst
// pruefte das oben nur, dass gar nichts mehr geht.
quotaLimit = Infinity;
localStorage.clear();
resetLocalWriteState();
fskMod.saveFsk({ level: 6, verified: true, verifiedAt: "2026-01-01T00:00:00.000Z", method: "parent" });
ok("(Gegenprobe) mit Platz greift die Ruecksperre genauso",
   fskMod.relockAfterGuardianLoss() === true && fskMod.loadFsk()?.level === 0);

// Gegenprobe 2: eine HOCHstufung, die am vollen Speicher scheitert, darf den
// bestehenden Satz NICHT wegnehmen — sonst waere aus dem Schutz ein Loeschwerk
// geworden. Die sichere Seite ist hier der ALTE Stand.
localStorage.clear();
resetLocalWriteState();
quotaLimit = Infinity;
fskMod.saveFsk({ level: 6, verified: true, verifiedAt: "2026-01-01T00:00:00.000Z", method: "parent" });
quotaLimit = "aregoland_fsk".length + localStorage.getItem("aregoland_fsk").length;
const hoch = fskMod.saveFsk({ level: 18, verified: true, verifiedAt: "2026-02-02T00:00:00.000Z", method: "eudi", eudiHash: "h".repeat(200) });
ok("eine gescheiterte Hochstufung meldet ehrlich `false`", hoch === false);
ok("und laesst den bisherigen Stand stehen, statt ihn wegzunehmen",
   fskMod.loadFsk()?.level === 6);

quotaLimit = Infinity;
localStorage.clear();
resetLocalWriteState();

// ── 9) Der Wert-Topf bietet nichts an, was keinen Stempel hat (1409b) ──────
//
// Gemessen in 1409k (Fall 2): `setValueAt` warf sein Schreib-Ergebnis weg,
// `syncValueChanged` sendete danach trotzdem. Faellt der Stempel weg, reist der
// eigene Stand mit leerem `updatedAt` — und der AELTERE Stand des
// Geschwistergeraets gewinnt den LWW-Vergleich. Betroffen sind neun Wert-Toepfe,
// darunter `link-safety-sync` und `unlock-secret-sync`; dort ist der aeltere
// Stand der LOCKERERE.
localStorage.clear();
resetLocalWriteState();
quotaLimit = Infinity;
engine.initSyncEngine();

const VPOT = "test_value_pot";
const VKEY = "aregoland_test_value";
const VAT = `aregoland_sync_at_${VPOT}`;
engine.registerSyncedValue({
  pot: VPOT,
  read: () => { const raw = readLocal(VKEY); return raw ? JSON.parse(raw) : null; },
  apply: (v) => { writeLocal(VKEY, JSON.stringify(v)); },
});

// a) Gegenprobe zuerst: mit Platz wird der Wert ganz normal angeboten.
const seitV = engine.exportChangesSince(null).maxSeq;
writeLocal(VKEY, JSON.stringify({ s: 1 }));
engine.syncValueChanged(VPOT);
let vDelta = engine.exportChangesSince(seitV).changes.filter((c) => c.pot === VPOT);
ok('(Gegenprobe) mit Platz reist der Wert als „upsert“',
   vDelta.length === 1 && vDelta[0].op === "upsert");
ok("und er traegt einen echten Stempel", !!engine.buildFullState((p) => p === VPOT).pots[VPOT]?.[0]?.updatedAt);

// b) Der gemessene Fall: der Speicher nimmt den Stempel nicht an. Der Wert liegt
//    (er ersetzt nur einen vorhandenen Schluessel), der Stempel waere NEU — und
//    genau der passt nicht mehr hinein.
localStorage.clear();
resetLocalWriteState();
quotaLimit = Infinity;
writeLocal(VKEY, JSON.stringify({ s: 2 }));
localStorage.setItem("ballast", "b".repeat(2000));
const seitV2 = engine.exportChangesSince(null).maxSeq;
quotaLimit = "ballast".length + 2000 + VKEY.length + JSON.stringify({ s: 2 }).length + 10;
ok("(Aufbau) der Speicher lehnt den Stempel wirklich ab",
   writeLocal(VAT, "2026-09-09T00:00:00.000Z") === false);
resetLocalWriteState(); // Brett und Merker aus dem Aufbau wieder weg

engine.syncValueChanged(VPOT);
const angeboten = engine.exportChangesSince(seitV2).changes.filter((c) => c.pot === VPOT);
// Solange das Brett den Stempel haelt, IST er der Stand, den die App meint — der
// Wert reist also ganz normal, nur mit dem Stempel vom Brett. Frueher las
// `readValueAt` direkt am `localStorage` und sah ihn nicht: dann reiste der Wert
// mit LEEREM Stempel, und der aeltere Stand des Geschwistergeraets gewann.
ok("mit dem Stempel vom Nachhol-Brett reist der Wert weiterhin",
   angeboten.length === 1 && angeboten[0].op === "upsert");
ok("und zwar mit genau diesem Stempel, nicht mit einem leeren",
   !!angeboten[0].updatedAt && angeboten[0].updatedAt === readLocal(VAT));

// b2) Und der Fall, in dem der Stempel auch aufs Nachhol-Brett nicht mehr passt:
//     auf einem vollen Geraet liegen dort typischerweise schon Warteschlangen.
//     Jetzt liegt er WIRKLICH nirgends — dann wird gar nichts angeboten, statt
//     mit leerem Stempel zu reisen.
localStorage.clear();
resetLocalWriteState();
quotaLimit = Infinity;
writeLocal(VKEY, JSON.stringify({ s: 3 }));
const seitV2b = engine.exportChangesSince(null).maxSeq;
quotaLimit = 10;
for (let i = 0; i < 4; i++) writeLocal(`brett_gross_${i}`, "x".repeat(500 * 1024));
for (let i = 0; i < 6000; i++) {
  const k = `brett_klein_${i}`;
  writeLocal(k, "xxxxxxxx");
  if (readLocal(k) === null) break; // ab hier nimmt das Brett nichts mehr an
}
ok("(Aufbau) der Stempel kommt weder in den Speicher noch aufs Brett",
   writeLocal(VAT, "2026-09-09T00:00:00.000Z") === false && readLocal(VAT) === null);

engine.syncValueChanged(VPOT);
ok("ein Wert ohne Stempel wird gar nicht erst angeboten",
   engine.exportChangesSince(seitV2b).changes.filter((c) => c.pot === VPOT).length === 0);
// Und er gilt nicht als gesendet: sobald wieder Platz ist, geht er von selbst raus.
quotaLimit = Infinity;
localStorage.clear();
resetLocalWriteState();
writeLocal(VKEY, JSON.stringify({ s: 3 }));
const seitV2c = engine.exportChangesSince(null).maxSeq;
engine.syncValueChanged(VPOT);
ok("und sobald wieder Platz ist, geht er von selbst hinaus",
   engine.exportChangesSince(seitV2c).changes.some((c) => c.pot === VPOT && c.op === "upsert"));

// c) Und der Neustart, bei dem auch das Nachhol-Brett weg ist (kein IndexedDB,
//    privates Fenster). Jetzt liegt der Stempel WIRKLICH nirgends: der eigene
//    Stand traegt kein Alter mehr, und ein AELTERER Fern-Stand duerfte ihn
//    trotzdem nicht kampflos ueberschreiben — bei `link_safety` und
//    `unlock_secret` ist der aeltere Stand der lockerere (**P16**).
localStorage.clear();
resetLocalWriteState();
quotaLimit = Infinity;
writeLocal(VKEY, JSON.stringify({ s: 2 }));
localStorage.setItem("ballast", "b".repeat(2000));
// So eng, dass der VORHANDENE Wert-Schluessel noch ersetzt werden kann (gleiche
// Groesse), ein NEUER Stempel-Schluessel aber nicht mehr hineinpasst — und das
// Brett ist voll. Genau diese Lage ist der Schaden: der Fern-Wert wird
// uebernommen, sein Stempel nicht, und danach steht der lockerere Stand da, ohne
// dass ihn je jemand gesetzt haette.
quotaLimit = "ballast".length + 2000 + VKEY.length + JSON.stringify({ s: 2 }).length + 10;
for (let i = 0; i < 4; i++) writeLocal(`brett2_gross_${i}`, "x".repeat(500 * 1024));
for (let i = 0; i < 6000; i++) {
  const k = `brett2_klein_${i}`;
  writeLocal(k, "xxxxxxxx");
  if (readLocal(k) === null) break;
}
const seitV2d = engine.exportChangesSince(null).maxSeq;
ok("(Aufbau) der Stempel liegt nirgends und wird weiter abgewiesen",
   writeLocal(VAT, "2026-09-09T00:00:00.000Z") === false && readLocal(VAT) === null);
ok("(Aufbau) der Wert-Schluessel selbst laesst sich aber noch ersetzen",
   writeLocal(VKEY, JSON.stringify({ s: 2 })) === true);

const alt = { id: "v", value: { s: 0 }, updatedAt: "2020-01-01T00:00:00.000Z" };
await engine.applySyncState(
  { type: "sync_state", full: false, maxSeq: seitV2d + 5, pots: { [VPOT]: [alt] }, ts: "2020-01-01T00:00:00.000Z" },
  "tablet",
);
ok("der aeltere Fern-Stand ueberschreibt den eigenen nicht",
   JSON.parse(readLocal(VKEY)).s === 2);

// Gegenprobe: mit Platz und ohne abgewiesenen Stempel gewinnt der NEUERE
// Fern-Stand ganz normal — sonst pruefte das oben nur, dass nichts mehr ankommt.
quotaLimit = Infinity;
localStorage.clear();
resetLocalWriteState();
writeLocal(VKEY, JSON.stringify({ s: 2 }));
const seitV3 = engine.exportChangesSince(null).maxSeq;
await engine.applySyncState(
  { type: "sync_state", full: false, maxSeq: seitV3 + 1,
    pots: { [VPOT]: [{ id: "v", value: { s: 9 }, updatedAt: "2030-01-01T00:00:00.000Z" }] },
    ts: "2030-01-01T00:00:00.000Z" },
  "tablet",
);
ok("(Gegenprobe) ein neuerer Fern-Stand kommt weiterhin an",
   JSON.parse(readLocal(VKEY)).s === 9);

quotaLimit = Infinity;
localStorage.clear();
resetLocalWriteState();

// ── 10) Was nicht liegt, geht nicht hinaus und gilt nicht als angenommen ────
//
// Die Bruchart aus 1409: die Stelle meldet Erfolg, schickt eine Meldung raus
// oder reicht etwas an ein anderes Geraet weiter, obwohl nichts liegt. Geprueft
// wird je Baustelle EIN Vertreter — nicht jede der 79 Stellen, sondern der
// Schreib-Helfer, ueber den sie alle laufen.
//
// Der Aufbau ist ueberall derselbe: Ballast belegt den Speicher, danach passt
// nichts Neues mehr hinein. Die Gegenprobe mit Platz steht jeweils daneben —
// ohne sie pruefte der Lauf nur, dass gar nichts mehr geht.
function speicherVoll(ballastChars = 2000) {
  localStorage.clear();
  resetLocalWriteState();
  quotaLimit = Infinity;
  localStorage.setItem("ballast", "b".repeat(ballastChars));
  quotaLimit = "ballast".length + ballastChars + 20;
}
function speicherFrei() {
  quotaLimit = Infinity;
  localStorage.clear();
  resetLocalWriteState();
}

// a) Einkauf (1409e): nach dem geschluckten Schreibvorgang ging
//    `announceShoppingList()` P2P an die anderen Menschen — der Eintrag stand
//    bei allen anderen und bei mir nicht.
const shopping = await import("../src/app/lib/shopping-list.ts");
speicherFrei();
ok("(Gegenprobe) mit Platz entsteht der Eintrag",
   !!shopping.addManualItem({ name: "Milch" }));
speicherVoll();
ok("am vollen Speicher meldet das Anlegen ehrlich nichts",
   shopping.addManualItem({ name: "Brot" }) === undefined);
ok("und im Speicher selbst liegt die Liste nicht",
   localStorage.getItem("aregoland_shopping_items") === null);
// Verschwunden ist er trotzdem nicht: das Nachhol-Brett haelt ihn, und der
// naechste gelungene Schreibvorgang legt ihn wirklich ab (**P16**). Nur
// ANGEKUENDIGT wurde nichts — das ist der Unterschied, um den es geht.
ok("das Nachhol-Brett haelt ihn aber weiter",
   shopping.loadShoppingItems().some((i) => i.name === "Brot"));

// b) Taschengeld (1409e): hier haengt Geld dran — eine bestaetigte Buchung, die
//    nirgends liegt, ist fuer das Kind verschwunden.
//
//    Seit 1889x ist „nirgends" die Frage und nicht „nicht im
//    Schluessel-Speicher". Faengt das Nachhol-Brett die Buchung auf, steht sie
//    im Buch DIESES Geraets (`readLedger` liest ueber `readLocal`), sie senkt
//    den Stand, sie uebersteht den Neustart — dann ist sie getaetigt und muss
//    auch hinaus. Vorher gab der Helfer auch dafuer `null` zurueck: der
//    Verwalter sah die Ausgabe in seinem Buch, bekam „nicht gebucht" zu sehen,
//    und das Kind erfuhr nie davon (**P16**).
const pm = await import("../src/app/lib/pocket-money.ts");
speicherFrei();
const gebucht = pm.addPocketMoneyExpense({ childId: "k1", amountCents: 100, note: "Eis", createdBy: "g1" });
ok("(Gegenprobe) mit Platz entsteht die Buchung", !!gebucht);
speicherVoll();
// Zu gross fuers Brett (512 KB je Schluessel) — die Buchung liegt wirklich nirgends.
ok("am vollen Speicher entsteht keine Buchung, die es NIRGENDS gibt",
   pm.addPocketMoneyExpense({ childId: "k1", amountCents: 200, note: "K".repeat(600_000), createdBy: "g1" }) === null);
ok("und im Buch dieses Geraets steht sie dann auch nicht",
   !pm.loadPocketMoneyLedger("k1").some((e) => e.amountCents === 200));
ok("was das Brett auffaengt, ist dagegen eine Buchung",
   !!pm.addPocketMoneyExpense({ childId: "k1", amountCents: 300, note: "Kino", createdBy: "g1" }));
ok("… und die steht dann auch im Buch dieses Geraets",
   pm.loadPocketMoneyLedger("k1").some((e) => e.note === "Kino"));

// c) Tagebuch (1409e): ein Eintrag liegt NUR auf diesem Geraet.
const diary = await import("../src/app/lib/diary.ts");
speicherFrei();
ok("(Gegenprobe) mit Platz entsteht der Eintrag",
   !!diary.saveDiaryEntry({ text: "Heute war schoen", mood: undefined }));
speicherVoll();
ok("am vollen Speicher meldet das Speichern ehrlich nichts",
   diary.saveDiaryEntry({ text: "x".repeat(200), mood: undefined }) === null);
ok("und eine Fern-Uebernahme gilt nicht als angenommen",
   diary.applyIncomingDiaryEntry({ id: "d9", date: "2026-01-01", text: "y".repeat(200), photos: [], voices: [], createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" }) === false);

// d) Neuverbinden (1409f): DIE sichere Seite. Geht die Wahl nicht hinein und die
//    Phase doch, steht sie auf „chosen" ohne Wahl — `activeRestoreFilter()` gibt
//    dann `null` zurueck, also KEIN Filter: es kaeme alles zurueck, auch die
//    abgewaehlten Gruppen. Nichts ist hier sicher, alles ist frei.
const restore = await import("../src/app/lib/restore-choice.ts");
speicherFrei();
restore.beginRestoreChoice();
ok("(Gegenprobe) mit Platz wird die Wahl uebernommen",
   restore.saveRestoreChoice(["chats"], 30) === true && restore.getRestorePhase() === "chosen");
ok("und sie filtert wirklich", (restore.activeRestoreFilter()?.unticked ?? []).length > 0);

speicherFrei();
restore.beginRestoreChoice();
localStorage.setItem("ballast", "b".repeat(2000));
// Genau so eng, dass die kleinen Schluessel (Phase, Untergrenze) noch
// hineingehen, die WAHL selbst aber nicht mehr. Waere der Speicher fuer alle
// drei zu klein, pruefte der Lauf nur, dass gar nichts mehr geht — und der
// eigentliche Fall (Wahl fehlt, Phase steht) kaeme nie vor.
const belegt = "ballast".length + 2000 + "aregoland_restore_phase".length + "pending".length;
quotaLimit = belegt + "aregoland_restore_floor".length + 24 + 10;
ok("(Aufbau) die Untergrenze passt noch hinein",
   writeLocal("aregoland_restore_floor", "2026-01-01T00:00:00.000Z") === true);
dropLocal("aregoland_restore_floor");
ok("(Aufbau) die Wahl passt wirklich NICHT mehr hinein",
   restore.saveRestoreChoice(["chats"], 30) === false);
ok("SICHERE SEITE: die Phase bleibt bei „pending\", es wird gar nichts geholt",
   restore.getRestorePhase() === "pending" && restore.isRestoreQuestionOpen() === true);
// Die eigentliche Zusicherung, und zwar als Wenn-Dann: steht die Phase auf
// „chosen", MUSS ein Filter dastehen. Sonst holt der Abgleich alles zurueck,
// auch die abgewaehlten Gruppen — die freie Seite statt der sicheren.
ok("niemals „chosen\" ohne Filter",
   restore.getRestorePhase() !== "chosen" || restore.activeRestoreFilter() !== null);

// e) Welt (1409g): die „angenommen\"-Tueren melden nicht mehr `true`, wenn nichts
//    liegt. Ihre Aufrufer werfen den Rueckgabewert zwar meist weg — dann geht es
//    still verloren statt falsch gemeldet zu werden, und der Mensch erfaehrt es
//    ueber die Status-Karte (`localWriteFailure`).
const world = await import("../src/app/lib/world-storage.ts");
speicherFrei();
ok("(Gegenprobe) mit Platz wird der Filter uebernommen",
   world.internalSaveFilter({ id: "f1", name: "A", updatedAt: "2026-01-01T00:00:00.000Z" }) === true);
speicherVoll();
ok("am vollen Speicher gilt der Filter NICHT als uebernommen",
   world.internalSaveFilter({ id: "f2", name: "x".repeat(200), updatedAt: "2026-02-02T00:00:00.000Z" }) === false);
ok("und der Mensch kann es sehen", localWriteFailure() !== null);

// f) Verwalter-Freigabe (1409m): ohne Replay-Merker keine Zulassung — sonst
//    waere nach einem Neustart bei weiter vollem Speicher eine AELTERE Freigabe
//    wieder zulaessig.
const ledger = await import("../src/app/lib/guardian-grant-ledger.ts");
speicherFrei();
ok("(Gegenprobe) mit Platz wird die Freigabe zugelassen",
   ledger.admitGuardianGrant("calendar:h1", "2026-05-05T00:00:00.000Z") === true);
speicherVoll();
ok("am vollen Speicher gilt sie NICHT als zugelassen",
   ledger.admitGuardianGrant("calendar:h2", "2026-06-06T00:00:00.000Z") === false);

// g) Der Einmal-Teil der Kind-Verknuepfung (1409m): gilt er als eingeloest, ohne
//    dass es irgendwo steht, koennte ihn nach einem Neustart ein ZWEITES Kind mit
//    demselben abfotografierten Code einloesen (**S12**).
const tickets = await import("../src/app/lib/child-link-tickets.ts");
speicherFrei();
const teil = tickets.issueChildLinkTicket().ticket;   // 1589: Ausstellen liefert {ticket, stored}
ok("(Gegenprobe) mit Platz laesst sich der Teil einloesen",
   tickets.claimChildLinkTicket(teil, "kind-1") === true);
speicherFrei();
const teil2 = tickets.issueChildLinkTicket().ticket;
localStorage.setItem("ballast", "b".repeat(2000));
quotaLimit = localStorage.getItem("aregoland_child_link_tickets") === null
  ? "ballast".length + 2000
  : "ballast".length + 2000 + "aregoland_child_link_tickets".length + localStorage.getItem("aregoland_child_link_tickets").length;
ok("am vollen Speicher gilt er NICHT als eingeloest",
   tickets.claimChildLinkTicket(teil2, "kind-1") === false);

speicherFrei();
// ── 11) Eine ERLAUBNIS, die nirgends liegt, schaltet nichts frei (1409z) ────
//
// Gefunden vom Tester an dem Stand, den 1409n gebaut hat. Die Lese-Regel aus
// 1409n („wer einen `writeLocal`-Schluessel liest, liest ihn ueber `readLocal`")
// wurde dort auf ALLE Dateien mit einem Topf am Verteiler angewandt — auch auf
// zwei, die keine Warteschlange fuehren, sondern eine ERLAUBNIS:
//
//   * der Anker-Satz (`guardian-anchors.ts`): wer darf lokal ueberhaupt zum
//     Verwalter werden (**R1**),
//   * die Konto-Geraete-Liste (`account-devices.ts`): ist das eines MEINER
//     Geraete (Stilllegung ausstellen, eigene Nachricht erkennen).
//
// Ueber das Nachhol-Brett gelesen galt damit etwas als erlaubt, das der Speicher
// nie angenommen hatte. Die Trennlinie laeuft nicht zwischen „hat einen Topf"
// und „hat keinen", sondern zwischen Erlaubnis und Warteschlange.
localStorage.clear();
resetLocalWriteState();
quotaLimit = Infinity;
const anker = await import("../src/app/lib/guardian-anchors.ts");
const geraete = await import("../src/app/lib/account-devices.ts");

// a) Der Anker-Satz.
localStorage.setItem("aregoland_guardian_anchors",
  JSON.stringify([{ id: "verwalter-alt", updatedAt: "2026-01-01T00:00:00.000Z" }]));
localStorage.setItem("ballast", "b".repeat(2000));
quotaLimit = "ballast".length + 2000 + "aregoland_guardian_anchors".length
  + localStorage.getItem("aregoland_guardian_anchors").length;

ok("(Aufbau) der alte Verwalter ist verankert", anker.isGuardianAnchored("verwalter-alt"));
const angelegt = anker.addGuardianAnchor("verwalter-neu");
ok("(Aufbau) der Speicher hat den neuen Anker wirklich abgelehnt", angelegt === false);
ok("SICHERE SEITE: der nicht abgelegte Verwalter gilt NICHT als verankert",
   anker.isGuardianAnchored("verwalter-neu") === false);
ok("und der alte Anker steht weiter", anker.isGuardianAnchored("verwalter-alt"));

// Gegenprobe: mit Platz wird derselbe Verwalter sehr wohl verankert — sonst
// pruefte das oben nur, dass gar nichts mehr geht.
quotaLimit = Infinity;
localStorage.clear();
resetLocalWriteState();
ok("(Gegenprobe) mit Platz wird derselbe Verwalter verankert",
   anker.addGuardianAnchor("verwalter-neu") === true && anker.isGuardianAnchored("verwalter-neu"));

// b) Die Konto-Geraete-Liste.
localStorage.clear();
resetLocalWriteState();
quotaLimit = Infinity;
const ROSTER = "aregoland_account_devices";
const nurMeins = { "geraet-alt": { deviceId: "geraet-alt", publicKeyJwk: { kty: "EC" }, isMain: true, updatedAt: "2026-01-01T00:00:00.000Z" } };
localStorage.setItem(ROSTER, JSON.stringify(nurMeins));
localStorage.setItem("ballast", "b".repeat(2000));
quotaLimit = "ballast".length + 2000 + ROSTER.length + localStorage.getItem(ROSTER).length;

const mitFremd = JSON.stringify({
  ...nurMeins,
  "geraet-fremd": { deviceId: "geraet-fremd", publicKeyJwk: { kty: "EC" }, isMain: false, updatedAt: "2026-06-01T00:00:00.000Z" },
});
ok("(Aufbau) der Speicher hat die erweiterte Liste wirklich abgelehnt",
   writeLocal(ROSTER, mitFremd) === false);
ok("SICHERE SEITE: ein nicht abgelegtes Geraet gilt NICHT als meins",
   geraete.getAccountRoster().every((d) => d.deviceId !== "geraet-fremd"));
ok("und das eigene Geraet steht weiter in der Liste",
   geraete.getAccountRoster().some((d) => d.deviceId === "geraet-alt"));

quotaLimit = Infinity;
localStorage.clear();
resetLocalWriteState();

console.log(failed === 0 ? "\nAlles gruen." : `\n${failed} Pruefung(en) rot.`);
process.exit(failed === 0 ? 0 : 1);
