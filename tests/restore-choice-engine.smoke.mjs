// Aufgabe 869 — die Wahl beim Neuverbinden am ECHTEN Verteiler (sync-engine).
//
// `restore-choice.smoke.mjs` prüft die Regel für sich. Hier läuft sie dort, wo
// sie wirkt: an den registrierten Töpfen.
//
// Worauf es ankommt:
//
//  1) DER EMPFÄNGER MUSS SELBST FILTERN. Ein Geschwister-Gerät auf altem Stand
//     kennt das Filter-Feld nicht und schickt seinen VOLLEN Bestand. Verließe
//     sich der Frischling auf die Gegenseite, wäre die Wahl des Nutzers eine
//     Zierde — es käme trotzdem alles an, und niemand würde es merken.
//
//  2) DER SENDER MUSS TROTZDEM FILTERN. Sonst reist die abgewählte Datenmenge
//     erst über die Leitung und wird dann weggeworfen — genau das, was der
//     Nutzer mit „nur 30 Tage" vermeiden wollte.
//
//  3) DAS ANGEBOT DARF KEINE INHALTE TRAGEN. Es ist eine reine Mengen-Auskunft
//     (Anzahl/Bytes/Zeitspanne) — steht da erst der Inhalt drin, wäre die Frage
//     „was willst du holen?" gestellt, NACHDEM alles geflossen ist.
//
// Lauf:  npx tsx tests/restore-choice-engine.smoke.mjs

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
  if (!cond) failed++;
};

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
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.Event = class { constructor(t) { this.type = t; } };
globalThis.CustomEvent = class { constructor(t, o) { this.type = t; this.detail = o?.detail; } };
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };

const { registerSyncPot, applySyncState, buildFullState, buildRestoreOffer } =
  await import("../src/app/lib/sync-engine.ts");
const { beginRestoreChoice, saveRestoreChoice, activeRestoreFilter, completeRestore, getRestorePhase } =
  await import("../src/app/lib/restore-choice.ts");

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse("2026-07-01T12:00:00.000Z");
const iso = (ms) => new Date(ms).toISOString();

/** Ein Topf im Arbeitsspeicher — die Engine sieht ihn wie jeden echten. */
function memoryPot(pot, seed = []) {
  const items = [...seed];
  registerSyncPot({
    pot,
    idOf: (i) => i.id,
    updatedAtOf: (i) => i.updatedAt,
    applyUpsert: (item) => {
      const idx = items.findIndex((x) => x.id === item.id);
      if (idx >= 0) {
        if (Date.parse(items[idx].updatedAt) >= Date.parse(item.updatedAt)) return false;
        items[idx] = item;
      } else items.push(item);
      return true;
    },
    applyRemove: (id) => {
      const before = items.length;
      const idx = items.findIndex((x) => x.id === id);
      if (idx >= 0) items.splice(idx, 1);
      return items.length !== before;
    },
    readState: () => items,
  });
  return items;
}

const chats = memoryPot("chat_message");
const events = memoryPot("cal_event");
const devices = memoryPot("account_device", [{ id: "self", updatedAt: iso(NOW - 900 * DAY) }]);

// ── Die Wahl: nur Chats, nur 30 Tage ───────────────────────────────────────
beginRestoreChoice();
saveRestoreChoice(["chats"], 30, NOW);
ok("Filter steht", !!activeRestoreFilter());

// ── 1) Empfangsseite: das Geschwister schickt ALLES (alter Stand) ──────────
await applySyncState(
  {
    type: "sync_state",
    full: true,
    maxSeq: 42,
    ts: iso(NOW),
    origin: "Altes Handy",
    pots: {
      chat_message: [
        { id: "neu", updatedAt: iso(NOW - 2 * DAY) },
        { id: "alt", updatedAt: iso(NOW - 200 * DAY) },
      ],
      cal_event: [{ id: "termin", updatedAt: iso(NOW - 1 * DAY) }],
      account_device: [{ id: "handy", updatedAt: iso(NOW - 800 * DAY) }],
    },
  },
  "handy-1",
);

ok("gewählte Datenart im Zeitraum kommt an", chats.some((c) => c.id === "neu"));
ok("zu alter Chat bleibt draußen — auch wenn das Geschwister ihn schickt", !chats.some((c) => c.id === "alt"));
ok("abgewählter Kalender bleibt draußen", events.length === 0);
ok(
  "Grundlagen kommen trotz Zeit-Grenze an (Geräte-Liste, 800 Tage alt)",
  devices.some((d) => d.id === "handy"),
);

// Nach dem Durchgang ist die Rückholung abgeschlossen. Die Wahl gilt weiter
// (1708), aber nur für das, was es beim Wählen schon gab — der laufende Abgleich
// bleibt für Neues offen (siehe unten).
ok("Rückhol-Phase ist abgeschlossen", getRestorePhase() === "done");

await applySyncState(
  {
    type: "sync_state",
    full: false,
    maxSeq: 43,
    ts: iso(NOW),
    pots: { cal_event: [{ id: "spaeter", updatedAt: iso(NOW + 1000) }] },
  },
  "handy-1",
);
ok("danach kommt auch die abgewählte Datenart wieder an (nur Neues)", events.some((e) => e.id === "spaeter"));

// ── 2) Senderseite: der Voll-Stand trägt das Abgewählte gar nicht erst ─────
completeRestore();
beginRestoreChoice();
saveRestoreChoice(["chats"], 30, NOW);
const filter = activeRestoreFilter();

chats.length = 0;
chats.push({ id: "frisch", updatedAt: iso(NOW - 3 * DAY) }, { id: "uralt", updatedAt: iso(NOW - 400 * DAY) });
events.length = 0;
events.push({ id: "termin", updatedAt: iso(NOW - 1 * DAY) });

const state = buildFullState(undefined, filter);
ok("gesendet wird nur die gewählte Datenart", !state.pots.cal_event);
// 1708: Die Wahl spricht über das, was es beim Wählen gab. Was danach geändert
// wurde, ist Neues und reist — auch in einer abgewählten Gruppe.
events.push({ id: "nach-der-wahl", updatedAt: iso(NOW + 1000) });
const later = buildFullState(undefined, filter);
ok("… Neues nach der Wahl reist trotzdem mit", later.pots.cal_event?.length === 1 && later.pots.cal_event[0].id === "nach-der-wahl");
events.pop();
ok("… und darin nur der gewählte Zeitraum", state.pots.chat_message?.length === 1);
ok("… nämlich der frische Eintrag", state.pots.chat_message?.[0]?.id === "frisch");
ok("Grundlagen reisen immer mit", !!state.pots.account_device);

const unfiltered = buildFullState();
ok("ohne Filter bleibt der Voll-Stand vollständig", unfiltered.pots.cal_event?.length === 1 && unfiltered.pots.chat_message?.length === 2);

// ── 2b) Ein Topf, den der Frischling nicht kennt (1708) ────────────────────
// Nichts davon liegt hier, und nach einem Update wäre alles davon gewollt. Der
// Merker darf darüber nicht hinweg, sonst käme es nie wieder.
completeRestore();
{
  const seqBefore = JSON.parse(store.get("aregoland_sync_peer_seq") ?? "{}")["handy-2"];
  await applySyncState(
    { type: "sync_state", full: true, maxSeq: 77, ts: iso(NOW), pots: { pot_einer_neueren_fassung: [{ id: "x", updatedAt: iso(NOW) }] } },
    "handy-2",
  );
  const seqAfter = JSON.parse(store.get("aregoland_sync_peer_seq") ?? "{}")["handy-2"];
  ok("unbekannter Topf: der Merker bleibt stehen", seqBefore === undefined && seqAfter === undefined);
  await applySyncState(
    { type: "sync_state", full: true, maxSeq: 78, ts: iso(NOW), pots: { chat_message: [{ id: "bekannt", updatedAt: iso(NOW) }] } },
    "handy-2",
  );
  ok("Gegenprobe: ganz übernommen rückt er vor", JSON.parse(store.get("aregoland_sync_peer_seq") ?? "{}")["handy-2"] === 78);
  chats.splice(chats.findIndex((c) => c.id === "bekannt"), 1);
}

// ── 3) Das Angebot: Mengen, keine Inhalte ─────────────────────────────────
const offer = buildRestoreOffer();
ok("Angebot nennt die Zahl der Chats", offer.chat_message?.n === 2);
ok("Angebot nennt eine Größe", typeof offer.chat_message?.bytes === "number" && offer.chat_message.bytes > 0);
ok("Angebot nennt die Zeitspanne", offer.chat_message?.oldest === iso(NOW - 400 * DAY));
const asText = JSON.stringify(offer);
ok("Angebot trägt KEINE Einträge/IDs", !asText.includes("uralt") && !asText.includes("frisch"));
ok("leerer Topf steht gar nicht erst im Angebot", (() => {
  memoryPot("diary_entry");
  return !buildRestoreOffer().diary_entry;
})());

console.log(failed === 0 ? "\nAlles grün." : `\n${failed} Fehler.`);
process.exit(failed === 0 ? 0 : 1);
