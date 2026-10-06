// Aufgabe 800 — Der Verlauf darf am vollen Speicher nicht zerbrechen.
//
// Drei Wege, auf denen bisher etwas verloren ging:
// 1) QUOTA: `saveHistory` schrieb nackt in den localStorage. Lief er über, flog
//    der Fehler bis in die ErrorBoundary (Absturz) oder verschwand im
//    P2P-Empfang spurlos — und DANACH nahm der Raum gar nichts mehr an, auch
//    keinen reinen Text. Jetzt: kürzen, weiterschreiben, den Nutzer warnen.
// 2) SPIEGEL: Die Nachricht trägt nur die Medien-Id. An ein eigenes Gerät
//    gespiegelt zeigte die ins Leere (leere Bild-Blase). `internalizeMedia` legt
//    die mitgereisten Bytes unter DERSELBEN Id ab.
// 3) LÖSCHEN: Die Bytes liegen im Medien-Speicher, nicht im Verlauf — den
//    Verlauf zu löschen ließ sie liegen.
//
// Lauf:  npx tsx tests/chat-history-quota.smoke.mjs

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
  if (!cond) failed++;
};

// ── Browser-Ersatz ──────────────────────────────────────────────────────────
// localStorage mit echtem Kontingent: `setItem` wirft, wenn der Gesamt-Inhalt
// die Grenze reißt — genau das Verhalten, um das es geht. Wie beim 781a-Test
// Eigenbau statt Fremd-Abhängigkeit.
let quotaLimit = Infinity;
function makeLocalStorage() {
  return new Proxy({}, {
    get(t, k) {
      if (k === "getItem") return (key) => (key in t ? t[key] : null);
      if (k === "setItem") return (key, v) => {
        const others = Object.keys(t).reduce((s, kk) => (kk === key ? s : s + kk.length + t[kk].length), 0);
        if (others + key.length + String(v).length > quotaLimit) {
          const err = new Error("quota");
          err.name = "QuotaExceededError";
          throw err;
        }
        t[key] = String(v);
      };
      if (k === "removeItem") return (key) => { delete t[key]; };
      if (k === "length") return Object.keys(t).length;
      if (k === "key") return (i) => Object.keys(t)[i] ?? null;
      // Anything else goes red, not empty — a missing method answered
      // `undefined` once and hid a whole sweep (2118).
      throw new Error(`localStorage stand-in has no ${String(k)}`);
    },
  });
}

const rows = new Map();
// Schalter, um das Lesen scheitern zu lassen (Datenbank klemmt). Nötig, weil
// `chat-media.ts` die einmal geöffnete Datenbank festhält — `open` später
// auszutauschen bliebe wirkungslos, der Fehler muss aus dem Lesen kommen.
let idbReadFails = false;
let idbReadFailures = 0; // how many reads failed — the event the mirror test waits on (2585)
function makeIndexedDB() {
  const store = {
    put: (v) => { rows.set(v.id, v); return {}; },
    get: (k) => {
      const r = {};
      queueMicrotask(() => {
        if (idbReadFails) { idbReadFailures++; r.error = new Error("lesen klemmt"); r.onerror?.(); return; }
        r.result = rows.get(k);
        r.onsuccess?.();
      });
      return r;
    },
    getKey: (k) => { const r = {}; queueMicrotask(() => { r.result = rows.has(k) ? k : undefined; r.onsuccess?.(); }); return r; },
    delete: (k) => { rows.delete(k); return {}; },
    indexNames: { contains: () => true },
    createIndex: () => {},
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
globalThis.window = {
  dispatchEvent: () => true,
  addEventListener: () => {},
  removeEventListener: () => {},
  location: { protocol: "https:", host: "localhost", origin: "https://localhost" },
};
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };

const { saveHistory, loadHistory, clearChatLocal } = await import("../src/app/lib/chats.ts");
const { internalizeMedia, externalizeMedia, getChatMedia } = await import("../src/app/lib/chat-media.ts");
const { loadChatStorageState, clearChatStorageState } =
  await import("../src/app/lib/chat-storage-state.ts");

// Was der Nutzer zu sehen bekommt — der Kern von „nicht still verlieren".
//
// Seit dem Umbau auf die Absage am Ort (`0 App Module.md` 0.1.56) ist das KEIN
// Toast mehr: der volle Speicher trifft auch den EMPFANG, wo gerade niemand
// etwas gedrückt hat. Der Zustand wird gemerkt und über dem betroffenen Verlauf
// angezeigt — und er BLEIBT, bis das Speichern wieder klappt. Genau das prüfen
// wir hier, statt einer Einblendung, die von selbst verschwindet.
const zustand = (raum = ROOM) => loadChatStorageState(raum);
// Der Zustand hängt AM RAUM — das Räumen darum an allen, die dieser Test nutzt.
const clearToasts = () => { for (const r of [ROOM, "c:d", "e:f", "g:h"]) clearChatStorageState(r); };

// 2943 (I LOW 8): dated like `saveHistory` dates a new message (`storedAt`),
// so the "largest fitting rest" below is computed on the bytes really written.
const msg = (id, text = "hallo") => ({
  id, text, sender: "them", timestamp: "12:00", storedAt: 1_700_000_000_000, status: "delivered", type: "text",
});

// ── 1) Quota: kürzen statt werfen ───────────────────────────────────────────

const ROOM = "a:b";

// Reichlich Platz: ganz normaler Lauf, nichts fällt weg.
quotaLimit = Infinity;
saveHistory(ROOM, [msg("m1"), msg("m2")]);
ok("mit Platz wird alles gespeichert", loadHistory(ROOM).length === 2);
ok("dabei keine Meldung an den Nutzer", zustand() === null);

// Jetzt so eng, dass die vollen 300 nicht passen — aber eine gekürzte Fassung schon.
const many = Array.from({ length: 300 }, (_, i) => msg(`x${i}`, "x".repeat(40)));
quotaLimit = 12_000;
let threw = false;
try { saveHistory(ROOM, many); } catch { threw = true; }
ok("wirft nicht mehr (kein Absturz, kein stiller Verlust)", !threw);

const trimmed = loadHistory(ROOM);
ok("es wurde gekürzt gespeichert statt gar nicht", trimmed.length > 0 && trimmed.length < 300);
// Die NEUESTEN müssen überleben — sie sind der Grund für den Schreibvorgang.
ok("die jüngste Nachricht ist dabei", trimmed[trimmed.length - 1].id === "x299");
ok("die ältesten sind die, die wegfallen", trimmed[0].id !== "x0");
ok("der Nutzer wird gewarnt (nicht still)", zustand() === "trimmed");

// Der Kern: es darf nicht mehr weggeworfen werden als nötig. Jede Nachricht,
// die gepasst hätte und trotzdem fiel, ist für immer weg. Also nachrechnen,
// wie viele wirklich Platz gehabt hätten — genau so viele müssen dastehen.
const fitting = (() => {
  let n = 0;
  while (n < many.length) {
    const probe = "aregoland_msg_" + ROOM;
    if (probe.length + JSON.stringify(many.slice(-(n + 1))).length > quotaLimit) break;
    n++;
  }
  return n;
})();
ok(`es bleibt der größtmögliche Rest (${trimmed.length} von ${fitting} möglichen)`, trimmed.length === fitting);

// Der eigentliche Folgeschaden von früher: Ist der Topf einmal voll, muss ein
// simpler Text trotzdem noch durchkommen.
clearToasts();
saveHistory(ROOM, [msg("t1", "kurzer text")]);
ok("nach dem vollen Topf geht reiner Text weiter", loadHistory(ROOM).some((m) => m.id === "t1"));

// Zweiter Anlauf im selben Raum: die Warnung wiederholt sich nicht endlos.
clearToasts();
quotaLimit = 12_000;
saveHistory(ROOM, many);
ok("die Kürzung bleibt EIN Zustand, keine zweite Meldung", zustand() === "trimmed");

// Ein kurzer Verlauf, dessen ÄLTESTE Nachricht ein dickes Bild ist: keine grobe
// Stufe greift bei so wenigen Stücken — die Leiter muss trotzdem bis nach unten
// gehen, sonst geht die gerade eingetroffene Nachricht verloren.
// Das Kontingent gilt für den ganzen Origin, also erst die Räume der Tests davor
// wegräumen — sonst drücken die hier mit rein und nichts passt mehr.
clearToasts();
quotaLimit = Infinity;
localStorage.removeItem("aregoland_msg_" + ROOM);
const shortRoom = "g:h";
const fatOld = { ...msg("alt", "x".repeat(3_500)), type: "image" };
const shortHistory = [fatOld, ...Array.from({ length: 8 }, (_, i) => msg(`n${i}`, "kurz"))];
quotaLimit = 4_000;
saveHistory(shortRoom, shortHistory);
const shortSaved = loadHistory(shortRoom);
ok("kurzer Verlauf mit dickem Alt-Bild: es wird trotzdem gespeichert", shortSaved.length > 0);
ok("… das dicke Alte ist raus, das Neue drin",
  !shortSaved.some((m) => m.id === "alt") && shortSaved.some((m) => m.id === "n7"));

// Nicht mal die kleinste Stufe passt: das ist der Fall, den der Nutzer wissen MUSS.
clearToasts();
quotaLimit = 60;
saveHistory("c:d", many);
// Der Zustand gehört zu DEM Raum, in dem er entstand — hier „c:d", nicht ROOM.
ok("passt gar nichts, wird deutlich gemeldet", zustand("c:d") === "unsaved");

quotaLimit = Infinity;

// ── 1b) Laut werden, wenn Medien-Bytes inline durchrutschen ──────────────────
// Anders als der Haus-Chat (`saveSpaceChatMessage`, erzwingt das Auslagern
// intern) verlässt sich `saveHistory` auf den Aufrufer: der 1:1-Chat braucht das
// Aufrufer-Wissen (Kontakt → `externalizeMedia`, eigenes Gerät →
// `internalizeMedia`). Vergisst ein künftiger Aufrufer es, landete früher STILL
// ein Bild im localStorage — die Quota-Bombe. Jetzt warnt `saveHistory` laut,
// speichert die Nachricht aber weiter (kein Verlust).
{
  const warned = [];
  const origWarn = console.warn;
  console.warn = (...a) => warned.push(a.join(" "));

  const GUARD_ROOM = "w:x";
  const inline = { ...msg("inline1"), type: "image", fileData: "data:image/jpeg;base64,PPP" }; // fileData, KEIN mediaId
  saveHistory(GUARD_ROOM, [inline]);
  ok("inline-Bytes ohne mediaId lösen eine laute Warnung aus", warned.some((w) => w.includes("mediaId")));
  ok("… die Nachricht steht trotzdem im Verlauf (nicht verworfen)", loadHistory(GUARD_ROOM).some((m) => m.id === "inline1"));

  // Zweiter Schreibvorgang im selben Raum: die Warnung wiederholt sich nicht.
  warned.length = 0;
  saveHistory(GUARD_ROOM, [inline, { ...msg("inline2"), type: "image", fileData: "data:image/jpeg;base64,QQQ" }]);
  ok("die Warnung kommt nur einmal je Raum", warned.length === 0);

  // Ein sauberer Verlauf (alles mit mediaId, wie nach dem Auslagern) warnt nie.
  warned.length = 0;
  saveHistory("y:z", [{ ...msg("clean1"), type: "image", mediaId: "cm-clean" }]);
  ok("ein sauberer Verlauf (mediaId gesetzt) warnt nicht", warned.length === 0);

  console.warn = origWarn;
}

// ── 2) Spiegel: die Id überlebt die Reise ───────────────────────────────────

// So kommt eine gespiegelte Nachricht vom eigenen Gerät an: Id UND Bytes.
const mirrored = await internalizeMedia({
  id: "m9", type: "image", mediaId: "cm-abc123", fileMime: "image/jpeg",
  fileData: "data:image/jpeg;base64,ZZZ",
}, "direct");

ok("gespiegelt: die Id bleibt, wie sie war", mirrored.mediaId === "cm-abc123");
// 2943: the record is sealed at rest — the bytes are read through the get path.
ok("gespiegelt: die Bytes liegen unter GENAU dieser Id", (await getChatMedia("cm-abc123"))?.dataUrl === "data:image/jpeg;base64,ZZZ");
ok("gespiegelt: die Bytes bleiben nicht in der Nachricht", !mirrored.fileData);
ok("gespiegelt: Art und Herkunft stimmen", rows.get("cm-abc123")?.kind === "photo" && rows.get("cm-abc123")?.origin === "direct");

// Ohne Id (Weg vom Kontakt, nicht vom eigenen Gerät) → frische Id wie bisher.
const fresh = await internalizeMedia({
  id: "m10", type: "image", fileMime: "image/jpeg", fileData: "data:image/jpeg;base64,YYY",
}, "direct");
ok("ohne Id wird wie gehabt eine neue vergeben", !!fresh.mediaId && fresh.mediaId !== "cm-abc123");

// Text-Nachrichten laufen unverändert durch (der häufigste Fall).
const plain = await internalizeMedia(msg("m11"), "direct");
ok("Text-Nachricht bleibt unangetastet", !plain.mediaId && plain.text === "hallo");

// Doppelte Zustellung: dieselbe Nachricht erreicht ein eigenes Gerät zweimal —
// direkt vom Kontakt UND gespiegelt vom Schwestergerät. Steht sie schon, darf
// der Nachzügler KEINE Bytes ablegen: auf die zeigt sonst nie eine Nachricht,
// kein Löschen erwischt sie, und in die Sicherung wandern sie trotzdem.
const { chatMirrorPot, mirrorChatMessage } = await import("../src/app/lib/chat-mirror-sync.ts");

const ROOM_M = "k:l";
// Der Direkt-Weg war zuerst da: die Nachricht steht schon im Verlauf, ihre
// Bytes liegen unter ihrer Id. (Fehlten sie, füllte der Spiegel sie seit 1830c
// unter GENAU dieser Id nach — das ist kein herrenloses Medium, sondern die
// Lücke, die geschlossen wird; geprüft in `media-retrieval.smoke.mjs`.)
saveHistory(ROOM_M, [{ ...msg("dup1"), type: "image", mediaId: "cm-direkt" }]);
rows.set("cm-direkt", { id: "cm-direkt", kind: "photo", origin: "direct", dataUrl: "data:image/jpeg;base64,DIR", storedAt: "2026-01-01T00:00:00.000Z" });
const rowsBefore = rows.size;
const appliedDup = await chatMirrorPot.applyUpsert(
  { roomId: ROOM_M, message: { ...msg("dup1"), type: "image", mediaId: "cm-spiegel", fileData: "data:image/jpeg;base64,DDD" } },
  { live: true },
);
ok("doppelt zugestellte Nachricht wird nicht ein zweites Mal eingetragen", appliedDup === false);
ok("… und hinterlässt dabei KEINE herrenlosen Bytes", rows.size === rowsBefore && !rows.has("cm-spiegel"));

// Der Normalfall dagegen: neue Nachricht → Bytes landen, Verlauf wächst.
const appliedNew = await chatMirrorPot.applyUpsert(
  { roomId: ROOM_M, message: { ...msg("neu1"), type: "image", mediaId: "cm-frisch", fileData: "data:image/jpeg;base64,EEE" } },
  { live: true },
);
ok("eine wirklich neue Spiegel-Nachricht wird übernommen", appliedNew === true);
ok("… ihre Bytes liegen unter der mitgeschickten Id", (await getChatMedia("cm-frisch"))?.dataUrl === "data:image/jpeg;base64,EEE");
ok("… und im Verlauf steht nur die Id, nicht die Bytes",
  loadHistory(ROOM_M).some((m) => m.id === "neu1" && m.mediaId === "cm-frisch" && !m.fileData));

// ── 2b) Die Sendeseite überlebt einen klemmenden Medien-Speicher ────────────
// Der Speicher WIRFT, wenn er nicht aufgeht (anderer Tab hält die alte Fassung).
// Ohne Fangen liefe das Spiegeln nie: die Nachricht käme auf keinem eigenen
// Gerät an, und der Fehler bliebe unbehandelt liegen.
const unhandled = [];
process.on("unhandledRejection", (e) => unhandled.push(e));

idbReadFails = true;
let mirrorThrew = false;
try {
  mirrorChatMessage("k:l", { ...msg("kaputt1"), type: "image", mediaId: "cm-weg" });
} catch { mirrorThrew = true; }
// Waits on the failed media read, not a fixed 30 ms: under gate load the clock
// lost (2585).
{
  const bis = Date.now() + 10_000;
  while (idbReadFailures === 0 && Date.now() < bis) await new Promise((r) => setTimeout(r, 10));
}
// Fixed wait on purpose: absence check — no unhandled rejection may arrive in this window.
await new Promise((r) => setTimeout(r, 30));
idbReadFails = false;

ok("Spiegeln wirft nicht, wenn der Medien-Speicher klemmt", !mirrorThrew);
ok("… und hinterlässt keinen unbehandelten Fehler", unhandled.length === 0);

// ── 3) Löschen räumt die Bytes mit weg ──────────────────────────────────────

const withMedia = await externalizeMedia({
  id: "p1", text: "Foto", sender: "me", timestamp: "12:00", status: "sent", type: "image",
  fileMime: "image/jpeg", fileData: "data:image/jpeg;base64,QQQ",
}, "direct");
saveHistory("e:f", [withMedia]);
ok("Vorbereitung: Bild liegt im Medien-Speicher", rows.has(withMedia.mediaId));

clearChatLocal("e:f");
// Deleting runs async (IndexedDB). Waits on the bytes being gone, not a fixed
// 20 ms: under gate load the clock lost (2585).
{
  const bis = Date.now() + 10_000;
  while (rows.has(withMedia.mediaId) && Date.now() < bis) await new Promise((r) => setTimeout(r, 10));
}

ok("Verlauf gelöscht", loadHistory("e:f").length === 0);
ok("… und die Bild-Bytes sind mit weg (nicht nur der Verweis)", !rows.has(withMedia.mediaId));

console.log(failed ? `\n${failed} FEHLGESCHLAGEN` : "\nALLE TESTS GRÜN");
process.exit(failed ? 1 : 0);
