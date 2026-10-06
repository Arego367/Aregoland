// Aufgabe 1649 — Der Geräte-Spiegel hängt am SPEICHER-PUNKT, nicht am Bildschirm.
//
// Der Befund: eine im Kreis geschriebene Nachricht wurde nie live auf die
// eigenen Geräte gespiegelt, ein im Kreis geteiltes Bild kam dort ÜBERHAUPT
// NIE an. Der Spiegel-Effekt im `ChatScreen` stieg eine Zeile vorher an
// `if (!isPairRoom(roomId)) return;` aus, und der Nachhol-Weg trägt keine
// Bytes — live zu, Puffer gesperrt, kein Weg.
//
// Gebaut ist die Antwort nicht als fünfter Riegel, sondern als Bauform (A20):
// `saveHistory` meldet jede NEU geschriebene Nachricht an den Spiegel
// (`chats.ts` → `setHistoryMirror`). Damit kann kein Schreiber das Spiegeln
// mehr vergessen — vier hatten es vergessen (MiniChat, DayView, App.tsx,
// der Gruppen-Zweig des ChatScreen).
//
// Gemessen wird hier auf der Leitung: was ginge wirklich als device-sync-Paket
// an die eigenen Geräte? Dafür wird `broadcast` des Verteilers abgefangen.
// Was ein zweites Gerät daraus MACHT, misst `chat-history-quota.smoke.mjs`
// (Empfangsseite `applyUpsert`); hier geht es allein um die Frage, ob überhaupt
// etwas losfährt — genau die war mit „nein" beantwortet.
//
// Lauf:  npx tsx tests/chat-mirror-writers.smoke.mjs

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
  if (!cond) failed++;
};

// ── Browser-Ersatz (Eigenbau, wie chat-history-quota) ───────────────────────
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
      if (k === "key") return (i) => Object.keys(t)[i] ?? null;
      if (k === "length") return Object.keys(t).length;
      // Anything else goes red, not empty — a missing method answered
      // `undefined` once and hid a whole sweep (2118).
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
    index: () => ({ openKeyCursor: () => ({}), openCursor: () => ({}) }),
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

const { saveHistory, loadHistory, moveGroupChatLocal } = await import("../src/app/lib/chats.ts");
const { externalizeMedia } = await import("../src/app/lib/chat-media.ts");
const { getDeviceSync } = await import("../src/app/lib/device-sync.ts");
const { initChatMirrorSync, chatMirrorPot } = await import("../src/app/lib/chat-mirror-sync.ts");

// Die Leitung abhören: was würde wirklich an die eigenen Geräte gehen?
const sent = [];
getDeviceSync().broadcast = async (event) => { sent.push(event); };
const chatPakete = () => sent.filter((e) => e.pot === "chat_message");
const seit = () => { const n = chatPakete().length; return () => chatPakete().slice(n); };

initChatMirrorSync();

// 2943 (I LOW 8): `saveHistory` dates a message new to the store (`storedAt`).
// The fixtures carry one already, so the quota arithmetic below measures the
// same bytes that get written.
const msg = (id, over = {}) => ({
  id, text: "hallo", sender: "me", timestamp: "12:00", storedAt: 1_700_000_000_000, status: "sent", type: "text", ...over,
});

const GRUPPE = "group-abc123";
const PAAR = "a1:b2";

// ── 1) Der Befund selbst: Kreis-Nachricht geht auf die Leitung ──────────────
{
  const neu = seit();
  saveHistory(GRUPPE, [msg("g1")]);
  const pakete = neu();
  ok("Kreis-Nachricht wird an die eigenen Geräte gespiegelt", pakete.length === 1);
  ok("… unter der Gruppen-Kennung, unübersetzt",
    pakete[0]?.item?.roomId === GRUPPE && pakete[0]?.item?.message?.id === "g1");
}

// ── 2) 1:1 unverändert (keine Regression) ──────────────────────────────────
{
  const neu = seit();
  saveHistory(PAAR, [msg("p1")]);
  ok("1:1-Nachricht wird weiterhin gespiegelt", neu().length === 1);
}

// ── 3) Kein Doppel, kein Echo ──────────────────────────────────────────────
{
  const neu = seit();
  saveHistory(GRUPPE, [msg("g1")]);                     // derselbe Stand noch einmal
  saveHistory(GRUPPE, [msg("g1"), msg("g2")]);          // eine neue dazu
  const pakete = neu();
  ok("ein schon gespeicherter Stand fährt nicht noch einmal los", pakete.length === 1);
  ok("… und die wirklich neue Nachricht fährt", pakete[0]?.item?.message?.id === "g2");
}

// Der teuerste Fall: ein Eintrag, der VON einem eigenen Gerät kommt, darf nicht
// zurücklaufen. Der Spiegel-Empfang schreibt ihn in den Verlauf — über
// dasselbe `saveHistory`.
{
  const neu = seit();
  const angenommen = await chatMirrorPot.applyUpsert(
    { roomId: GRUPPE, message: { ...msg("g3"), sender: "them" } },
    { live: true },
  );
  ok("ein hereingespiegelter Kreis-Eintrag wird übernommen", angenommen === true);
  ok("… und läuft NICHT zurück auf die Leitung", neu().length === 0);
}

// Ein alter Chat, der nur geöffnet wird (Speicher-Stand noch einmal schreiben),
// schickt seine ganze Historie nicht los.
{
  const neu = seit();
  saveHistory(GRUPPE, loadHistory(GRUPPE));
  ok("einen alten Verlauf zu öffnen spiegelt gar nichts", neu().length === 0);
}

// ── 4) Das Bild — der Teil, für den es vorher „kein Weg" hieß ──────────────
{
  const bild = await externalizeMedia({
    ...msg("g4"), type: "image", fileMime: "image/jpeg",
    fileData: "data:image/jpeg;base64,AAAA",
  }, "direct");
  ok("Vorbereitung: die Bytes liegen im Medien-Speicher, der Verlauf trägt nur die Id",
    !!bild.mediaId && !bild.fileData && rows.has(bild.mediaId));

  const neu = seit();
  saveHistory(GRUPPE, [...loadHistory(GRUPPE), bild]);
  // Bytes load async. Waits on the envelope on the wire, not a fixed 30 ms: under
  // gate load the clock lost (2585).
  const bis = Date.now() + 10_000;
  while (neu().length === 0 && Date.now() < bis) await new Promise((r) => setTimeout(r, 10));
  // Fixed wait on purpose: absence check — no second envelope may arrive in this window.
  await new Promise((r) => setTimeout(r, 30));
  const pakete = neu();
  ok("ein im Kreis geteiltes Bild geht an die eigenen Geräte", pakete.length === 1);
  ok("… MIT den Bytes (drüben wäre die Id allein ein Verweis ins Leere)",
    pakete[0]?.item?.message?.fileData === "data:image/jpeg;base64,AAAA");
  ok("… und rein live, nie in die Outbox (5-MB-Base64 sprengt den Topf)",
    pakete[0]?.vol === true);
}

// ── 5) Anruf-Zeilen: nur die ausgehende reist ──────────────────────────────
// Eine verpasste Ansage protokolliert JEDES klingelnde Gerät für sich, mit
// eigener Zufalls-Id — gespiegelt stünde sie so oft im Verlauf, wie das Konto
// Geräte hat. Die ausgehende entsteht nur auf dem anrufenden Gerät.
{
  const neu = seit();
  const bestand = loadHistory(PAAR);
  saveHistory(PAAR, [...bestand, msg("c1", { type: "call", sender: "them", callDirection: "missed" })]);
  ok("eine verpasste Anruf-Zeile wird NICHT gespiegelt", neu().length === 0);

  const neu2 = seit();
  saveHistory(PAAR, [...loadHistory(PAAR), msg("c2", { type: "call", sender: "me", callDirection: "outgoing" })]);
  ok("die ausgehende Anruf-Zeile reist wie bisher", neu2().length === 1);
}

// ── 6) Was der Speicher NICHT annimmt, wird auch nicht behauptet (P16) ─────
// Reißt das Kontingent, schreibt `saveHistory` den größten passenden Rest. Was
// dabei wegfällt, liegt nicht da — es darf darum auch nicht an die eigenen
// Geräte gemeldet werden.
{
  const RAUM = "x1:y2";
  const lang = "L".repeat(400);
  const alle = [msg("q1", { text: lang }), msg("q2", { text: lang }), msg("q3", { text: lang })];
  // Das Kontingent gilt für den GANZEN Speicher, nicht für einen Schlüssel:
  // was schon dasteht, zählt mit. Genau so viel Platz lassen, dass zwei der drei
  // Nachrichten passen.
  const belegt = Object.keys(localStorage)
    .reduce((sum, k) => sum + k.length + localStorage.getItem(k).length, 0);
  quotaLimit = belegt + ("aregoland_msg_" + RAUM).length + JSON.stringify(alle.slice(1)).length;
  const neu = seit();
  saveHistory(RAUM, alle);
  quotaLimit = Infinity;
  const geschrieben = loadHistory(RAUM).map((m) => m.id);
  const gemeldet = neu().map((e) => e.item.message.id);
  ok("Vorbereitung: das Kontingent hat gekürzt", geschrieben.length > 0 && geschrieben.length < 3);
  ok("gespiegelt wird nur, was wirklich im Speicher steht",
    gemeldet.length === geschrieben.length && gemeldet.every((id) => geschrieben.includes(id)));
}

// ── 7) Die Absage bleibt eine Absage ───────────────────────────────────────
{
  const neu = seit();
  saveHistory(PAAR, [...loadHistory(PAAR), msg("p9")], { mirror: false });
  ok("`{ mirror: false }` hält den Spiegel wirklich zurück", neu().length === 0);
  ok("… und speichert trotzdem", loadHistory(PAAR).some((m) => m.id === "p9"));
}

// ── 8) Der Umzug einer Gruppe verschickt ihren Alt-Block NICHT ─────────────
// `moveGroupChatLocal` schreibt den ganzen alten Verlauf unter der neuen
// Kennung. Unter der neuen liegt in der Regel noch nichts — der Spiegel am
// Speicher-Punkt sähe also JEDE Nachricht als neu und schickte sie los
// (gemessen vor der Absage: 40 Nachrichten → 40 Pakete, drei Bilder → drei
// Pakete MIT den vollen Bytes; Deckel ist MAX_MESSAGES = 500). Verloren geht
// dadurch nichts: jedes Gerät zieht seinen eigenen Bestand selbst um
// (`group-move.ts` → `followGroupMove`, ausgelöst über `movedFrom`).
//
// Die Vorbedingung steht VOR jedem Ablesen und ist hier das Wichtigste: „nichts
// gefahren" ist trivial wahr, wenn der Umzug gar nichts bewegt hat.
{
  const ALT = "group-umzug-alt", ZIEL = "group-umzug-neu";
  saveHistory(ALT, Array.from({ length: 40 }, (_, i) => msg("u" + i)), { mirror: false });

  const neu = seit();
  const bewegt = moveGroupChatLocal(ALT, ZIEL);
  ok("Vorbedingung: der Umzug hat den Verlauf wirklich bewegt",
    bewegt === 40 && loadHistory(ZIEL).length === 40 && loadHistory(ALT).length === 0);
  ok("der umgezogene Alt-Block fährt NICHT an die eigenen Geräte", neu().length === 0);

  // Die Gegenprobe zur Absage: der Ziel-Raum ist dadurch nicht stumm geworden.
  const neu2 = seit();
  saveHistory(ZIEL, [...loadHistory(ZIEL), msg("u-danach")]);
  ok("… und eine danach geschriebene Nachricht fährt sehr wohl",
    neu2().length === 1 && neu2()[0]?.item?.message?.id === "u-danach");
}

// Dasselbe mit Bildern — der teure Teil: die Bytes hängen an der Medien-Id und
// würden beim Spiegeln nachgeladen und mitgeschickt.
{
  const ALT = "group-umzug-bild-alt", ZIEL = "group-umzug-bild-neu";
  const bilder = [];
  for (let i = 0; i < 3; i++) {
    bilder.push(await externalizeMedia({
      ...msg("ub" + i), type: "image", fileMime: "image/jpeg",
      fileData: "data:image/jpeg;base64,AAAA",
    }, "direct"));
  }
  saveHistory(ALT, bilder, { mirror: false });
  ok("Vorbereitung: die drei Bilder liegen mit Bytes im Medien-Speicher",
    bilder.every((b) => !!b.mediaId && !b.fileData && rows.has(b.mediaId)));

  const neu = seit();
  const bewegt = moveGroupChatLocal(ALT, ZIEL);
  // Fixed wait on purpose: absence check — no envelope may arrive in this window.
  await new Promise((r) => setTimeout(r, 30)); // Bytes würden asynchron nachgeladen
  ok("Vorbedingung: die Bilder sind wirklich umgezogen",
    bewegt === 3 && loadHistory(ZIEL).length === 3);
  ok("kein umgezogenes Bild fährt an die eigenen Geräte", neu().length === 0);
}

console.log(failed === 0 ? "\nAlle Prüfungen bestanden." : `\n${failed} Prüfung(en) fehlgeschlagen.`);
process.exit(failed === 0 ? 0 : 1);
