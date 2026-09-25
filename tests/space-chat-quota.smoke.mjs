// Aufgabe 827 — Der Haus-Chat-Verlauf darf am vollen Speicher nicht still sterben.
//
// `saveSpaceChatMessage` legte den ganzen Speicher-Vorgang in ein leeres
// `catch`: lief der localStorage über, kehrte die Funktion normal zurück, als
// wäre gespeichert worden — der Verlauf wuchs unbemerkt nie mehr. Neue
// Nachrichten standen im Fenster, waren nach dem Neuladen aber weg, ohne jede
// Meldung. Jetzt gilt dieselbe Linie wie im 1:1-Chat (saveHistory, Aufgabe
// 800): kürzen, weiterschreiben, den Nutzer warnen — und passt gar nichts,
// deutlich melden. Der Warte-Puffer (addPendingDecrypt) meldet genauso.
//
// Lauf:  npx tsx tests/space-chat-quota.smoke.mjs

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
  if (!cond) failed++;
};

// ── Browser-Ersatz ──────────────────────────────────────────────────────────
// localStorage mit echtem Kontingent, wie beim 800er-Test: `setItem` wirft,
// wenn der Gesamt-Inhalt die Grenze reißt — genau das Verhalten, um das es geht.
let quotaLimit = Infinity;
const backing = {};
globalThis.localStorage = new Proxy(backing, {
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
const usedChars = () =>
  Object.keys(backing).reduce((s, k) => s + k.length + backing[k].length, 0);

// space-chats zieht transitiv Module, die beim Laden window.location lesen —
// Minimal-Shim genügt, es wird nichts davon aufgerufen.
globalThis.window = {
  location: { protocol: "https:", host: "localhost", origin: "https://localhost" },
  addEventListener: () => {},
  removeEventListener: () => {},
  dispatchEvent: () => true,
};
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };

const {
  saveSpaceChatMessage, loadSpaceChatMessages,
  addPendingDecrypt, loadPendingDecrypt,
} = await import("../src/app/lib/space-chats.ts");
const { loadChatStorageState, clearChatStorageState } =
  await import("../src/app/lib/chat-storage-state.ts");

// Was der Nutzer zu sehen bekommt — der Kern von „nicht still verlieren".
//
// Seit dem Umbau auf die Absage am Ort (`0 App Module.md` 0.1.56) ist das KEIN
// Toast mehr: der volle Speicher trifft auch den EMPFANG, wo gerade niemand
// etwas gedrückt hat, und eine Einblendung wäre weg, bevor jemand hinsieht. Der
// Zustand wird stattdessen gemerkt und über dem betroffenen Verlauf angezeigt —
// hier prüfen wir genau diesen Zustand. Er ist die strengere Zusage: er bleibt,
// bis das Speichern wieder klappt.
const zustand = (kanal) => loadChatStorageState(kanal);

// Wegräumen wie ein geglückter Schreibvorgang in der App.
const clearToasts = () => { clearChatStorageState("kanal-a"); clearChatStorageState("kanal-b"); };

const msg = (id, channelId, text = "hallo") => ({
  id, channelId, authorId: "dev-1", authorName: "Testerin", text,
  timestamp: "2026-07-17T12:00:00.000Z",
});

// ── 1) Mit Platz: ganz normaler Lauf ────────────────────────────────────────

quotaLimit = Infinity;
const savedOk = await saveSpaceChatMessage("kanal-a", msg("a1", "kanal-a"));
ok("mit Platz wird gespeichert (Rückgabe true)", savedOk === true);
ok("… die Nachricht steht im Verlauf", loadSpaceChatMessages("kanal-a").some((m) => m.id === "a1"));
ok("… ohne Meldung an den Nutzer", zustand("kanal-a") === null);

// Bestand in einem ZWEITEN Kanal — der darf beim Kürzen von Kanal A nie fallen:
// alle Kanäle teilen sich EINEN Speicher-Schlüssel.
for (let i = 0; i < 5; i++) {
  await saveSpaceChatMessage("kanal-b", msg(`b${i}`, "kanal-b", "muss bleiben"));
}

// ── 2) Quota: kürzen statt still schlucken ──────────────────────────────────

// Kanal A dick machen, dann das Kontingent GENAU auf den Ist-Stand setzen:
// jede weitere Nachricht reißt es, eine gekürzte Fassung passt aber locker.
for (let i = 0; i < 200; i++) {
  await saveSpaceChatMessage("kanal-a", msg(`x${i}`, "kanal-a", "x".repeat(80)));
}
quotaLimit = usedChars();
clearToasts();

const trimSaved = await saveSpaceChatMessage("kanal-a", msg("x-neu", "kanal-a", "die Neue"));
const trimmed = loadSpaceChatMessages("kanal-a");
ok("am vollen Speicher wird gekürzt gespeichert (Rückgabe true)", trimSaved === true);
ok("… die jüngste Nachricht ist dabei", trimmed[trimmed.length - 1]?.id === "x-neu");
ok("… die ältesten sind die, die wegfallen", trimmed.length < 202 && trimmed[0]?.id !== "a1");
ok("… der Nutzer wird gewarnt (nicht still)", zustand("kanal-a") === "trimmed");
ok("… der andere Kanal bleibt vollständig", loadSpaceChatMessages("kanal-b").length === 5);

// Zweiter Anlauf im selben Kanal: die Warnung wiederholt sich nicht endlos.
clearToasts();
quotaLimit = usedChars();
await saveSpaceChatMessage("kanal-a", msg("x-neu2", "kanal-a", "noch eine"));
// Der Zustand ist derselbe wie beim ersten Mal — er steht, statt sich zu
// wiederholen. Genau darum braucht es keine Dämpfung mehr.
ok("die Kürzung bleibt EIN Zustand, keine zweite Meldung", zustand("kanal-a") === "trimmed");
ok("… gespeichert wird trotzdem weiter", loadSpaceChatMessages("kanal-a").some((m) => m.id === "x-neu2"));

// ── 3) Passt gar nichts: deutlich melden, nichts zerstören ──────────────────

clearToasts();
const before = loadSpaceChatMessages("kanal-a").length;
quotaLimit = 10; // nicht einmal die jüngste Nachricht allein passt
const lostSaved = await saveSpaceChatMessage("kanal-a", msg("verloren", "kanal-a", "kommt nie an"));
ok("passt gar nichts, meldet save das (Rückgabe false)", lostSaved === false);
ok("… und deutlich an den Nutzer", zustand("kanal-a") === "unsaved");
ok("… der alte Verlauf bleibt unversehrt stehen", loadSpaceChatMessages("kanal-a").length === before);

// ── 4) Warte-Puffer: gleicher Speicher, gleiche Ehrlichkeit ─────────────────

clearToasts();
quotaLimit = Infinity;
ok("Warte-Puffer nimmt mit Platz an (Rückgabe true)",
  addPendingDecrypt("kanal-a", msg("p1", "kanal-a")) === true);
ok("… und hält die Nachricht", loadPendingDecrypt("kanal-a").some((m) => m.id === "p1"));

clearToasts();
quotaLimit = 10;
ok("Warte-Puffer am vollen Speicher meldet den Verlust (Rückgabe false)",
  addPendingDecrypt("kanal-a", msg("p2", "kanal-a")) === false);
ok("… mit deutlicher Meldung an den Nutzer", zustand("kanal-a") === "unsaved");

quotaLimit = Infinity;

console.log(failed === 0 ? "\nAlle Checks bestanden." : `\n${failed} Check(s) fehlgeschlagen.`);
process.exit(failed === 0 ? 0 : 1);
