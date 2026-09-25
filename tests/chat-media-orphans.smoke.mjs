// Aufgabe 821 — Medien, auf die keine Nachricht mehr zeigt.
//
// Seit die Bytes nicht mehr IN der Nachricht stecken, nimmt eine wegfallende
// Nachricht nur noch den VERWEIS mit: die Bytes bleiben für immer liegen,
// überleben „Chatverlauf löschen" und wandern weiter in die Sicherung.
// `sweepOrphanedChatMedia` räumt sie weg.
//
// Der Test dreht sich vor allem um das, was dabei NICHT passieren darf: ein
// Bild löschen, auf das noch eine Nachricht zeigt. Das wäre endgültig — der
// nächste Sicherungs-Lauf räumt es binnen Minuten auch aus der Cloud, und ein
// Server, der es zurückgibt, ist nicht vorgesehen (eiserne Regel).
//
// Lauf:  npx tsx tests/chat-media-orphans.smoke.mjs

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
  if (!cond) failed++;
};

// ── Browser-Ersatz ──────────────────────────────────────────────────────────
// Wie beim 781a-/800a-Test Eigenbau statt fake-indexeddb: eine Fremd-
// Abhängigkeit braucht Aras' Freigabe und lohnt dafür nicht.

// Ein Größen-Deckel je Wert, statt „alles wirft": genau so verhält sich der
// enge Origin, um den es geht — die lange Merkliste passt nicht mehr, die kurze
// Tages-Marke schon. Ohne diesen Unterschied bliebe der Quota-Pfad ungeprüft,
// und der ist der heikelste: dort entscheidet sich, ob das Aufräumen am vollen
// Speicher bloß wirkungslos oder auch noch dauerhaft teuer wird.
let maxValueLength = Infinity;
function makeLocalStorage() {
  return new Proxy({}, {
    get(t, k) {
      if (k === "getItem") return (key) => (key in t ? t[key] : null);
      if (k === "setItem") return (key, v) => {
        if (String(v).length > maxValueLength) {
          const e = new Error("quota");
          e.name = "QuotaExceededError";
          throw e;
        }
        t[key] = String(v);
      };
      if (k === "removeItem") return (key) => { delete t[key]; };
      if (k === "length") return Object.keys(t).length;
      if (k === "key") return (i) => Object.keys(t)[i] ?? null;
      // Anything else the code asks for goes red, not empty: a missing `key`
      // once answered `undefined`, `localStorageKeys()` swallowed the throw
      // into „no histories", and the sweep skipped every direct medium
      // unnoticed (2118).
      throw new Error(`localStorage stand-in has no ${String(k)}`);
    },
  });
}

const rows = new Map();
function makeIndexedDB() {
  const store = {
    put: (v) => { rows.set(v.id, v); return {}; },
    get: (k) => { const r = {}; queueMicrotask(() => { r.result = rows.get(k); r.onsuccess?.(); }); return r; },
    getKey: (k) => { const r = {}; queueMicrotask(() => { r.result = rows.has(k) ? k : undefined; r.onsuccess?.(); }); return r; },
    delete: (k) => { rows.delete(k); return {}; },
    indexNames: { contains: () => true },
    createIndex: () => {},
    // Der Schlüssel-Cursor über `originKindStoredAt` — der Weg, auf dem das
    // Aufräumen die Ids holt, OHNE eine einzige DataURL zu laden. Der Ersatz
    // liefert darum bewusst auch nur Schlüssel und Primärschlüssel: läse der
    // Code je die Bytes mit, fiele es hier auf.
    index: () => ({
      openKeyCursor: (range) => {
        const origin = range.lower[0];
        // Ein Datensatz ohne `origin` hat keinen Index-Eintrag — echtes
        // IndexedDB überspringt ihn, wenn der Schlüsselpfad nicht auflösbar ist.
        const hits = [...rows.values()].filter((r) => r.origin === origin);
        const req = {};
        let i = 0;
        const step = () => queueMicrotask(() => {
          if (i >= hits.length) { req.result = null; req.onsuccess?.(); return; }
          const r = hits[i++];
          req.result = { key: [r.origin, r.kind, r.storedAt], primaryKey: r.id, continue: step };
          req.onsuccess?.();
        });
        step();
        return req;
      },
      // Der WERT-Cursor über dieselbe Herkunfts-Range — `sumChatMediaBytes` muss
      // die DataURLs anfassen (die Größe steht nur in den Bytes), liefert darum
      // ganze Datensätze statt nur Schlüssel.
      openCursor: (range) => {
        const origin = range.lower[0];
        const hits = [...rows.values()].filter((r) => r.origin === origin);
        const req = {};
        let i = 0;
        const step = () => queueMicrotask(() => {
          if (i >= hits.length) { req.result = null; req.onsuccess?.(); return; }
          req.result = { value: hits[i++], continue: step };
          req.onsuccess?.();
        });
        step();
        return req;
      },
    }),
  };
  return {
    open: () => {
      const req = {};
      queueMicrotask(() => {
        req.result = {
          objectStoreNames: { contains: () => false },
          createObjectStore: () => store,
          transaction: () => {
            const tx = { objectStore: () => store };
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
}

globalThis.localStorage = makeLocalStorage();
globalThis.indexedDB = makeIndexedDB();
globalThis.IDBKeyRange = { bound: (lower, upper) => ({ lower, upper }) };

const { sweepOrphanedChatMedia, putChatMedia, sumChatMediaBytes } = await import("../src/app/lib/chat-media.ts");

const SWEEP_KEY = "aregoland_chat_media_swept";
const ORPHAN_KEY = "aregoland_chat_media_orphans";
const DAY = 24 * 60 * 60 * 1000;

/** Ein Medium hinlegen. `origin` entscheidet, welche Quelle es referenzieren kann. */
const lay = (id, origin = "direct") =>
  putChatMedia({ id, kind: "photo", origin, dataUrl: "data:image/jpeg;base64,AAA", storedAt: "2020-01-01T00:00:00.000Z" });

/** Eine Bild-Nachricht, die auf ein Medium zeigt. */
const imgMsg = (id, mediaId) => ({ id, text: "Foto", type: "image", mediaId });

/** Den Lauf erneut zulassen — sonst bremst ihn der Tages-Abstand. */
const allowSweep = () => localStorage.removeItem(SWEEP_KEY);

/** Die Vermerke um `days` Tage zurückdatieren: so vergeht die Frist ohne Warten. */
const ageOrphans = (days) => {
  const seen = JSON.parse(localStorage.getItem(ORPHAN_KEY) ?? "{}");
  for (const id of Object.keys(seen)) seen[id] -= days * DAY;
  localStorage.setItem(ORPHAN_KEY, JSON.stringify(seen));
};

// ── 1) Der Kern: erst vormerken, dann erst löschen ──────────────────────────

localStorage.setItem("aregoland_msg_a:b", JSON.stringify([imgMsg("m1", "cm-genutzt")]));
await lay("cm-genutzt");
await lay("cm-waise");

await sweepOrphanedChatMedia();

ok("erster Lauf löscht NICHTS — er merkt die Waise nur vor", rows.has("cm-waise"));
ok("… der Vermerk steht", !!JSON.parse(localStorage.getItem(ORPHAN_KEY))["cm-genutzt"] === false
  && !!JSON.parse(localStorage.getItem(ORPHAN_KEY))["cm-waise"]);
ok("… das genutzte Bild wird nicht einmal vorgemerkt", rows.has("cm-genutzt"));

// Ein zweiter Lauf sofort danach: der Tages-Abstand bremst ihn.
await lay("cm-zweite-waise");
await sweepOrphanedChatMedia();
ok("ein Lauf am selben Tag läuft gar nicht erst", !JSON.parse(localStorage.getItem(ORPHAN_KEY))["cm-zweite-waise"]);

// Jetzt ist die Frist um.
allowSweep();
ageOrphans(31);
await sweepOrphanedChatMedia();

ok("nach der Frist fällt die Waise", !rows.has("cm-waise"));
ok("… das genutzte Bild bleibt", rows.has("cm-genutzt"));
ok("… die frisch gesehene Waise bleibt (ihre Frist läuft erst)", rows.has("cm-zweite-waise"));

// ── 2) Die Nachricht kommt nach — der Vermerk muss fallen ───────────────────
// Der eigentliche Grund für die zwei Läufe: Bytes werden abgelegt, BEVOR die
// Nachricht im Verlauf steht. Ein Lauf, der einfach löscht, was er gerade nicht
// referenziert sieht, erwischt genau das eintreffende Bild.

await lay("cm-unterwegs");
allowSweep();
await sweepOrphanedChatMedia();
ok("Vorbereitung: das eintreffende Bild ist erst mal eine Waise",
  !!JSON.parse(localStorage.getItem(ORPHAN_KEY))["cm-unterwegs"]);

// Die Nachricht landet (React-Effekt, Spiegel, was auch immer) — verspätet.
localStorage.setItem("aregoland_msg_a:b", JSON.stringify([
  imgMsg("m1", "cm-genutzt"), imgMsg("m2", "cm-unterwegs"),
]));
allowSweep();
ageOrphans(31);
await sweepOrphanedChatMedia();

ok("die nachgereichte Nachricht rettet ihr Bild", rows.has("cm-unterwegs"));
ok("… und der Vermerk ist weg", !JSON.parse(localStorage.getItem(ORPHAN_KEY))["cm-unterwegs"]);

// ── 3) Alle Quellen, in denen eine mediaId stehen kann ──────────────────────
// Jede vergessene Quelle ist ein Bild, das gelöscht wird, obwohl eine Nachricht
// noch darauf zeigt.

// Gruppen-Räume heißen `group-…` und haben KEIN `:` — ein Präfix-Vergleich fasst
// sie mit, eine `:`-Prüfung (wie sie anderswo läuft) nicht.
localStorage.setItem("aregoland_msg_group-abc", JSON.stringify([imgMsg("g1", "cm-gruppe")]));
localStorage.setItem("aregoland_space_chats", JSON.stringify({ ch1: [imgMsg("s1", "cm-haus")] }));
// Der Warte-Puffer: neu ankommende Nachrichten tragen keine `mediaId` mehr (sie
// steht nicht in `WIRE_FIELDS`, fällt also auf beiden Seiten weg). BESTANDS-Einträge tragen
// sie weiter — und solange die im Puffer liegen, hält eine wartende Nachricht
// einen echten Verweis. Ist ihr Kanal-Eintrag aus dem 500er-Deckel gefallen, den
// einzigen. Darum bleibt der Puffer eine Quelle, die mitgelesen werden muss.
localStorage.setItem("aregoland_space_chat_pending_decrypt", JSON.stringify({
  ch2: [{ id: "s2", text: "", mediaId: "cm-wartet" }],
}));
await lay("cm-gruppe");
await lay("cm-haus", "space");
await lay("cm-wartet", "space");

allowSweep();
await sweepOrphanedChatMedia();
allowSweep();
ageOrphans(31);
await sweepOrphanedChatMedia();

ok("Gruppen-Verlauf (group-…, kein ':') wird gelesen", rows.has("cm-gruppe"));
ok("Haus-Chats werden gelesen", rows.has("cm-haus"));
ok("der Warte-Puffer des Haus-Chats wird gelesen", rows.has("cm-wartet"));

// ── 4) Ein unlesbarer Verlauf darf nichts kosten ────────────────────────────
// `loadHistory` weicht bei kaputtem JSON still auf `[]` aus. Täte das Aufräumen
// dasselbe, sähe ein unlesbarer Verlauf aus wie „referenziert nichts" und nähme
// seine Bilder mit.

// Ein Medium, das WIRKLICH fällig ist: vorgemerkt und über die Frist gealtert.
// Sonst prüft der Abschnitt nichts — ein frisch hingelegtes Bild überlebt den
// Lauf ohnehin, egal ob er abbricht oder nicht.
await lay("cm-faellig");
allowSweep();
await sweepOrphanedChatMedia();
ageOrphans(31);
ok("Vorbereitung: das Bild ist fällig (Frist ist um, keine Nachricht zeigt drauf)",
  !!JSON.parse(localStorage.getItem(ORPHAN_KEY))["cm-faellig"]);

localStorage.setItem("aregoland_msg_x:y", "{kaputt");
allowSweep();
let threw = false;
try { await sweepOrphanedChatMedia(); } catch { threw = true; }

ok("ein unlesbarer Verlauf bricht den Lauf ab", threw);
ok("… und das fällige Bild überlebt trotzdem", rows.has("cm-faellig"));
localStorage.removeItem("aregoland_msg_x:y");

// Gegenprobe: ohne den kaputten Verlauf fällt genau dieses Bild sofort — nur so
// ist bewiesen, dass oben der Abbruch es gerettet hat und nicht ein Zufall.
allowSweep();
await sweepOrphanedChatMedia();
ok("… ohne den kaputten Verlauf fällt es sofort (der Abbruch war die Rettung)", !rows.has("cm-faellig"));

// ── 5) Fehlt die Quelle ganz, bleibt die Herkunft unangetastet ──────────────
// „Nichts gelesen" ist von „nichts referenziert" nicht zu unterscheiden. Ein
// Zurückholen aus der Sicherung, dessen Verläufe scheitern (die Medien kommen
// unabhängig davon), sähe sonst aus wie „alles verwaist" — und die Bilder wären
// endgültig weg, auch aus der Cloud.

localStorage.removeItem("aregoland_space_chats");
localStorage.removeItem("aregoland_space_chat_pending_decrypt");
await lay("cm-haus-ohne-quelle", "space");
allowSweep();
await sweepOrphanedChatMedia();
allowSweep();
ageOrphans(31);
await sweepOrphanedChatMedia();

ok("ohne Haus-Verläufe wird kein Haus-Bild angefasst", rows.has("cm-haus-ohne-quelle"));
ok("… das Haus-Bild von vorhin auch nicht", rows.has("cm-haus"));

// Der Warte-Puffer darf die Sperre NICHT öffnen: er ist ein Seiten-Puffer, den
// schon eine einzige unentschlüsselbare Live-Nachricht anlegt — und
// `removePendingDecrypt` lässt sein leeres `{}` für immer liegen. Zählte er als
// „die Haus-Verläufe sind da", stünde die Sperre offen, sobald irgendwann mal
// eine Nachricht ohne Schlüssel eintraf.
localStorage.setItem("aregoland_space_chat_pending_decrypt", "{}");
allowSweep();
await sweepOrphanedChatMedia();
allowSweep();
ageOrphans(31);
await sweepOrphanedChatMedia();
ok("ein (leerer) Warte-Puffer öffnet die Sperre nicht", rows.has("cm-haus-ohne-quelle"));

// Auch ein GEFÜLLTER Puffer ist kein Verlauf.
localStorage.setItem("aregoland_space_chat_pending_decrypt", JSON.stringify({
  ch9: [{ id: "s9", text: "" }],
}));
allowSweep();
await sweepOrphanedChatMedia();
allowSweep();
ageOrphans(31);
await sweepOrphanedChatMedia();
ok("… ein gefüllter Warte-Puffer auch nicht", rows.has("cm-haus-ohne-quelle"));
localStorage.removeItem("aregoland_space_chat_pending_decrypt");

// Die 1:1-Seite räumt dabei weiter — die Sperre gilt je Herkunft, nicht global.
await lay("cm-1zu1-waise");
allowSweep();
await sweepOrphanedChatMedia();
allowSweep();
ageOrphans(31);
await sweepOrphanedChatMedia();
ok("… die 1:1-Seite räumt trotzdem weiter (Sperre gilt je Herkunft)", !rows.has("cm-1zu1-waise"));

// ── 5b) Voller Speicher: wirkungslos ist hinnehmbar, teuer nicht ────────────
// Passt die Merkliste nicht mehr, darf wenigstens die Tages-Marke stehen —
// sonst fährt JEDER App-Start wieder den vollen Scan über alle Verläufe.
// Ausgerechnet am vollen Speicher wäre das Aufräumen dann dauerhaft teuer.

await lay("cm-bei-vollem-topf");
allowSweep();
// Eng genug, dass die Merkliste (Id + Zeitstempel) nicht mehr passt, die
// Tages-Marke (ein ISO-Zeitstempel, 24 Zeichen) aber schon.
maxValueLength = 30;
await sweepOrphanedChatMedia();
maxValueLength = Infinity;

ok("am vollen Speicher steht die Tages-Marke trotzdem (kein Scan bei jedem Start)",
  !!localStorage.getItem(SWEEP_KEY));
ok("… und es wird nichts gelöscht (die Frist fängt lieber neu an)", rows.has("cm-bei-vollem-topf"));

// ── 6) Der Normalfall, um den es überhaupt geht ─────────────────────────────
// 502 Bild-Nachrichten, Deckel 500: zwei Nachrichten fallen aus dem Verlauf,
// ihre Bytes blieben ohne das Aufräumen für immer liegen.

for (const key of Object.keys(localStorage)) {
  if (key.startsWith("aregoland_msg_")) localStorage.removeItem(key);
}
rows.clear();
localStorage.removeItem(ORPHAN_KEY);

const kept = [];
for (let i = 0; i < 502; i++) {
  await lay(`cm-bild${i}`);
  if (i >= 2) kept.push(imgMsg(`m${i}`, `cm-bild${i}`)); // die zwei ältesten fielen raus
}
localStorage.setItem("aregoland_msg_a:b", JSON.stringify(kept));

allowSweep();
await sweepOrphanedChatMedia();
allowSweep();
ageOrphans(31);
await sweepOrphanedChatMedia();

ok("die zwei aus dem Deckel gefallenen Bilder sind weg",
  !rows.has("cm-bild0") && !rows.has("cm-bild1"));
ok("die 500 im Verlauf sind alle noch da", rows.size === 500);

// ── 7) sumChatMediaBytes — die Speicher-Anzeige WIEGT die ausgelagerten Bytes ─
// Für die „Wo liegen deine Daten?"-Aufteilung: seit die Medien in IndexedDB
// liegen, zählte ein 5-MB-Foto ohne diese Summe gar nicht mehr mit. Gewogen
// (nicht bloß gezählt) wird die DataURL als UTF-8-Bytes — streng je Herkunft.
rows.clear();
const url = (n) => "data:image/jpeg;base64," + "A".repeat(n);
await putChatMedia({ id: "sum-a", kind: "photo", origin: "direct", dataUrl: url(1000), storedAt: "2020-01-01T00:00:00.000Z" });
await putChatMedia({ id: "sum-b", kind: "voice", origin: "direct", dataUrl: url(500),  storedAt: "2020-01-02T00:00:00.000Z" });
await putChatMedia({ id: "sum-c", kind: "photo", origin: "space",  dataUrl: url(9000), storedAt: "2020-01-03T00:00:00.000Z" });
const directBytes = new Blob([url(1000)]).size + new Blob([url(500)]).size;
ok("sumChatMediaBytes('direct') wiegt genau die direct-Medien", (await sumChatMediaBytes("direct")) === directBytes);
ok("… und lässt die space-Medien außen vor (Herkunfts-Trennung)", (await sumChatMediaBytes("direct")) !== (await sumChatMediaBytes("space")));
ok("sumChatMediaBytes('space') wiegt genau das space-Medium", (await sumChatMediaBytes("space")) === new Blob([url(9000)]).size);
rows.clear();
ok("eine Herkunft ohne Medien ergibt 0", (await sumChatMediaBytes("direct")) === 0);

console.log(failed ? `\n${failed} FEHLGESCHLAGEN` : "\nALLE TESTS GRÜN");
process.exit(failed ? 1 : 0);
