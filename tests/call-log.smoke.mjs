// Aufgabe 440ae — Unit-Tests für die In-Chat-Anrufverlauf-Helfer (calls.ts).
//
// Hintergrund: Ein beendeter Anruf erscheint jetzt zusätzlich als zentrierte
// Anruf-Zeile IM Chat (wie eine normale Telefon-Anrufliste) — neben dem
// Anruf-Log für die Menschen-Liste. Hier abgesichert:
//
//   • buildCallChatMessage() baut eine StoredMessage vom Typ 'call' mit der
//     richtigen Richtung, Medium und Dauer; Sender = 'me' bei ausgehend.
//   • appendCallToHistory() hängt die Zeile an den persistierten Chat-Verlauf
//     an (und nur für speicherbare Rooms, nicht für Mock-IDs).
//   • saveCallLogEntry() + buildCallChatMessage() teilen sich dieselbe ID.
//
// Läuft als:  npx tsx tests/call-log.smoke.mjs

// ── localStorage-Ersatz + Browser-Globals (vor dem Import setzen) ────────────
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
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* schon gesetzt */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

const { buildCallChatMessage, appendCallToHistory, saveCallLogEntry, loadCallLog } = await import("../src/app/lib/calls.ts");
const { loadHistory } = await import("../src/app/lib/chats.ts");

let failed = 0;
function ok(cond, msg) {
  if (cond) { console.log(`✓ ${msg}`); }
  else { failed++; console.error(`✗ ${msg}`); }
}
function eq(a, b, msg) {
  ok(JSON.stringify(a) === JSON.stringify(b), `${msg}  (erwartet ${JSON.stringify(b)}, war ${JSON.stringify(a)})`);
}

// ── 1. buildCallChatMessage: Felder + Richtung ───────────────────────────────
console.log("\n── buildCallChatMessage ──");
{
  const out = buildCallChatMessage({ callType: "video", direction: "outgoing", durationSeconds: 65, timestamp: 1700000000000, rand: "abcde" });
  eq(out.type, "call", "Typ ist 'call'");
  eq(out.callMediaType, "video", "Medium übernommen");
  eq(out.callDirection, "outgoing", "Richtung übernommen");
  eq(out.callDurationSeconds, 65, "Dauer übernommen");
  eq(out.sender, "me", "ausgehend → sender 'me'");
  eq(out.id, "call-1700000000000-abcde", "ID deterministisch aus Zeitstempel + rand");

  const inc = buildCallChatMessage({ callType: "audio", direction: "missed", durationSeconds: null, timestamp: 1700000000000, rand: "x" });
  eq(inc.sender, "them", "eingehend/verpasst → sender 'them'");
  eq(inc.callDurationSeconds, null, "verpasst → keine Dauer");
}

// ── 2. appendCallToHistory: nur speicherbare Rooms ───────────────────────────
console.log("\n── appendCallToHistory ──");
{
  store.clear();
  const room = "AC-aaa:AC-bbb";
  const msg = buildCallChatMessage({ callType: "audio", direction: "incoming", durationSeconds: 12, timestamp: 1700000000000, rand: "r1" });
  appendCallToHistory(room, msg);
  const hist = loadHistory(room);
  eq(hist.length, 1, "Anruf-Zeile im Verlauf gespeichert");
  eq(hist[0].type, "call", "gespeicherte Zeile ist Typ 'call'");

  // Mock-/Ein-Wort-Room wird nicht persistiert.
  appendCallToHistory("mockid", msg);
  eq(loadHistory("mockid").length, 0, "Mock-Room wird nicht persistiert");
}

// ── 3. saveCallLogEntry teilt die ID mit der Chat-Zeile ──────────────────────
console.log("\n── geteilte ID zwischen Chat-Zeile und Anruf-Log ──");
{
  store.clear();
  const ts = 1700000000000;
  const msg = buildCallChatMessage({ callType: "audio", direction: "missed", durationSeconds: null, timestamp: ts, rand: "z9" });
  saveCallLogEntry({ id: msg.id, contactId: "AC-bbb", contactName: "Mia", contactAvatar: "", callType: "audio", direction: "missed", timestamp: ts, durationSeconds: null });
  const log = loadCallLog();
  eq(log.length, 1, "Anruf-Log-Eintrag geschrieben");
  eq(log[0].id, msg.id, "Anruf-Log und Chat-Zeile teilen dieselbe ID");
  eq(log[0].direction, "missed", "Richtung im Log korrekt");
}

// ── 4. Forgejo #29: Avatar wird nicht persistiert (Quota-Schutz) ─────────────
console.log("\n── Avatar wird nicht gespeichert (Forgejo #29) ──");
{
  store.clear();
  const ts = 1700000000000;
  saveCallLogEntry({ id: "a", contactId: "AC-x", contactName: "Mia", contactAvatar: "data:image/png;base64,AAAA", callType: "audio", direction: "missed", timestamp: ts, durationSeconds: null });
  const log = loadCallLog();
  eq("contactAvatar" in log[0], false, "neuer Eintrag enthält kein Avatar-Feld");
  eq(store.get("aregoland_call_log").includes("base64"), false, "Avatar landet nicht im Storage");

  // Altlast mit Avatar wird beim nächsten Schreiben mitmigriert (Feld entfernt).
  store.set("aregoland_call_log", JSON.stringify([{ id: "old", contactId: "AC-y", contactName: "Tom", contactAvatar: "data:image/png;base64,BBBB", callType: "audio", direction: "missed", timestamp: ts, durationSeconds: null }]));
  saveCallLogEntry({ id: "new", contactId: "AC-z", contactName: "Lea", callType: "audio", direction: "missed", timestamp: ts + 1, durationSeconds: null });
  const migrated = loadCallLog();
  eq(migrated.some((e) => "contactAvatar" in e), false, "alte Avatar-Altlast wird beim Schreiben entfernt");
}

// ── 5. Quota-Fehler crasht nicht (Forgejo #29) ───────────────────────────────
console.log("\n── Quota-Fehler wird abgefangen ──");
{
  store.clear();
  const realSet = globalThis.localStorage.setItem;
  let calls = 0;
  globalThis.localStorage.setItem = (k, v) => {
    if (k === "aregoland_call_log" && calls++ === 0) {
      const e = new Error("quota"); e.name = "QuotaExceededError"; throw e;
    }
    return realSet(k, v);
  };
  let threw = false;
  try {
    saveCallLogEntry({ id: "q", contactId: "AC-q", contactName: "Q", callType: "audio", direction: "missed", timestamp: 1, durationSeconds: null });
  } catch { threw = true; }
  globalThis.localStorage.setItem = realSet;
  eq(threw, false, "QuotaExceededError wird abgefangen — kein Crash");
  eq(loadCallLog().length, 1, "nach Retry ist der Eintrag gespeichert");
}

console.log(failed === 0 ? "\nAlle Tests bestanden." : `\n${failed} Test(s) fehlgeschlagen.`);
process.exit(failed === 0 ? 0 : 1);
