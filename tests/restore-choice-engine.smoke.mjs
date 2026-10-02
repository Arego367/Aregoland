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
//  3) „IST DAS NEU?" BEANTWORTET DER ABGLEICH (1708z). Gefragt wird der
//     Änderungs-Zeitpunkt, den der Absender aus seiner Historie mitschickt
//     (`changedAt`) — nie ein Feld des Topfs. Fehlt er (Absender auf altem
//     Stand), wird nichts ausgelassen. Und wer einen Eintrag übernimmt, gibt
//     denselben Zeitpunkt weiter: eine alte Sache wird unterwegs nicht neu.
//
//  4) DAS ANGEBOT DARF KEINE INHALTE TRAGEN. Es ist eine reine Mengen-Auskunft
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

const { registerSyncPot, applySyncState, buildFullState, buildRestoreOffer, syncUpsert } =
  await import("../src/app/lib/sync-engine.ts");
const { beginRestoreChoice, saveRestoreChoice, activeRestoreFilter, completeRestore, getRestorePhase,
  widenRestoreChoice, requestRestoreFilter, heldBackRows } =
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

// ── 1) Empfangsseite: das Geschwister schickt ALLES ───────────────────────
// Die Stempel der Töpfe sind absichtlich irreführend („jetzt"): gefragt werden
// darf nur `changedAt`.
await applySyncState(
  {
    type: "sync_state",
    full: true,
    maxSeq: 42,
    ts: iso(NOW),
    origin: "Altes Handy",
    pots: {
      chat_message: [
        { id: "neu", updatedAt: iso(NOW) },
        { id: "alt", updatedAt: iso(NOW) },
      ],
      cal_event: [{ id: "termin", updatedAt: iso(NOW) }],
      account_device: [{ id: "handy", updatedAt: iso(NOW) }],
    },
    changedAt: {
      chat_message: { neu: NOW - 2 * DAY, alt: NOW - 200 * DAY },
      cal_event: { termin: NOW - 1 * DAY },
      account_device: { handy: NOW - 800 * DAY },
    },
  },
  "handy-1",
);

ok("gewählte Datenart im Zeitraum kommt an", chats.some((c) => c.id === "neu"));
ok("zu alter Chat bleibt draußen — auch wenn das Geschwister ihn schickt", !chats.some((c) => c.id === "alt"));
ok("abgewählter Kalender bleibt draußen", events.length === 0);
ok(
  "Grundlagen kommen trotz Zeit-Grenze an (Geräte-Liste, vor 800 Tagen geändert)",
  devices.some((d) => d.id === "handy"),
);
ok(
  "wer übernimmt, gibt den Zeitpunkt des Absenders weiter — nicht den eigenen",
  buildFullState().changedAt?.chat_message?.neu === NOW - 2 * DAY,
);

// Nach dem Durchgang ist die Rückholung abgeschlossen. Die Wahl gilt weiter
// (1708), aber nur für das, was es beim Wählen schon gab.
ok("Rückhol-Phase ist abgeschlossen", getRestorePhase() === "done");

const delta = (pots, changedAt) =>
  applySyncState({ type: "sync_state", full: false, maxSeq: 43, ts: iso(NOW), pots, ...(changedAt ? { changedAt } : {}) }, "handy-1");
await delta({ cal_event: [{ id: "spaeter", updatedAt: iso(NOW - 900 * DAY) }] }, { cal_event: { spaeter: NOW + 1000 } });
ok("danach kommt auch die abgewählte Datenart wieder an (nur Neues)", events.some((e) => e.id === "spaeter"));
await delta({ cal_event: [{ id: "alt-delta", updatedAt: iso(NOW + 5 * DAY) }] }, { cal_event: { "alt-delta": NOW - 5 * DAY } });
ok("… aber nichts, was vor der Wahl zuletzt geändert wurde — gleich, was der Topf behauptet", !events.some((e) => e.id === "alt-delta"));
await delta({ chat_message: [{ id: "alt-geaendert", updatedAt: iso(NOW - 300 * DAY) }] }, { chat_message: { "alt-geaendert": NOW - 200 * DAY } });
ok("der Zeitraum gilt nicht für ein Delta", chats.some((c) => c.id === "alt-geaendert"));
await delta({ cal_event: [{ id: "ohne-angabe", updatedAt: "" }] });
ok("ohne Änderungs-Zeitpunkt (Absender auf altem Stand) wird nichts ausgelassen", events.some((e) => e.id === "ohne-angabe"));
chats.splice(chats.findIndex((c) => c.id === "alt-geaendert"), 1);

// ── 2) Senderseite: der Voll-Stand trägt das Abgewählte gar nicht erst ─────
completeRestore();
beginRestoreChoice();
saveRestoreChoice(["chats"], 30, NOW);
const filter = activeRestoreFilter();

// Der Bestand dieses Geräts kommt über die Cloud-Rückholung (ungefiltert, eine
// ausdrückliche Nutzer-Aktion): so liegt der Änderungs-Zeitpunkt in der
// Historie fest, ohne dass die Uhr gestellt werden muss.
chats.length = 0;
events.length = 0;
const fill = (pots, changedAt) =>
  applySyncState({ type: "sync_state", full: false, maxSeq: 50, ts: iso(NOW), pots, changedAt }, "cloud");
await fill(
  {
    chat_message: [{ id: "frisch", updatedAt: iso(NOW - 3 * DAY) }, { id: "uralt", updatedAt: iso(NOW - 400 * DAY) }],
    cal_event: [{ id: "termin", updatedAt: iso(NOW) }, { id: "nach-der-wahl", updatedAt: iso(NOW - 900 * DAY) }],
  },
  {
    chat_message: { frisch: NOW - 3 * DAY, uralt: NOW - 400 * DAY },
    cal_event: { termin: NOW - 1 * DAY, "nach-der-wahl": NOW + 1000 },
  },
);
ok("Aufbau: der Bestand liegt da", chats.length === 2 && events.length === 2);

const state = buildFullState(undefined, filter);
ok("gesendet wird von der abgewählten Datenart nur, was nach der Wahl geändert wurde", state.pots.cal_event?.length === 1 && state.pots.cal_event[0].id === "nach-der-wahl");
ok("… und darin nur der gewählte Zeitraum", state.pots.chat_message?.length === 1);
ok("… nämlich der frische Eintrag", state.pots.chat_message?.[0]?.id === "frisch");
ok("Grundlagen reisen immer mit", !!state.pots.account_device);
ok("jeder gesendete Eintrag trägt seinen Änderungs-Zeitpunkt", state.changedAt?.chat_message?.frisch === NOW - 3 * DAY);

const unfiltered = buildFullState();
ok("ohne Filter bleibt der Voll-Stand vollständig", unfiltered.pots.cal_event?.length === 2 && unfiltered.pots.chat_message?.length === 2);
events.splice(events.findIndex((e) => e.id === "nach-der-wahl"), 1);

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
    { type: "sync_state", full: true, maxSeq: 78, ts: iso(NOW), pots: { chat_message: [{ id: "bekannt", updatedAt: iso(NOW) }] }, changedAt: { chat_message: { bekannt: NOW } } },
    "handy-2",
  );
  ok("Gegenprobe: ganz übernommen rückt er vor", JSON.parse(store.get("aregoland_sync_peer_seq") ?? "{}")["handy-2"] === 78);
  chats.splice(chats.findIndex((c) => c.id === "bekannt"), 1);
}

// ── 2c) Die Historie räumt auf — und Altes bleibt alt (1708ao) ─────────────
// Über dem Deckel fallen die ältesten Zeilen weg, und der Horizont rückt auf die
// älteste verbliebene. Wer nach der Wahl genug ändert, schiebt ihn hinter die
// Wahl. Ein Eintrag, dessen Zeile wegfiel, darf trotzdem nicht als „nach der Wahl
// geändert" reisen: sein Zeitpunkt liegt verdichtet in einer eigenen Ablage.
{
  const alte = memoryPot("pinboard_entry");
  await applySyncState(
    { type: "sync_state", full: false, maxSeq: 90, ts: iso(NOW), pots: { pinboard_entry: [{ id: "alt-angepinnt", updatedAt: iso(NOW) }] }, changedAt: { pinboard_entry: { "alt-angepinnt": NOW - 200 * DAY } } },
    "cloud",
  );
  ok("Aufbau: der alte Eintrag liegt da, mit seinem Zeitpunkt", alte.length === 1 && buildFullState().changedAt?.pinboard_entry?.["alt-angepinnt"] === NOW - 200 * DAY);
  const viele = memoryPot("recipe");
  const t0 = Date.now();
  for (let i = 0; i < 4200; i++) {
    const item = { id: `r${i}`, updatedAt: iso(NOW + 1000) };
    viele.push(item);
    syncUpsert("recipe", item);
  }
  const after = buildFullState();
  const at = after.changedAt?.pinboard_entry?.["alt-angepinnt"];
  console.log(`    (4200 Änderungen in ${Date.now() - t0} ms; Zeitpunkt danach ${at})`);
  ok("Aufbau: die Zeile ist weggeräumt (die verdichtete Ablage trägt ihn)", !!store.get("aregoland_sync_history_condensed")?.includes("at"));
  ok("nach dem Aufräumen ist der alte Eintrag weiter alt — vor der Wahl", typeof at === "number" && at < NOW);
  ok("… und höchstens eine Stunde später als wirklich (aufgerundet, nie abgerundet)", at >= NOW - 200 * DAY && at - (NOW - 200 * DAY) < 60 * 60 * 1000);
  const abgewählt = { unticked: ["circles"], untickedBeforeMs: NOW };
  ok("ein Voll-Stand mit der Abwahl lässt ihn draußen", !buildFullState(undefined, abgewählt).pots.pinboard_entry);
  ok("Gegenprobe: was nach der Wahl geändert wurde, zählt als neu", after.changedAt?.recipe?.r4199 > NOW);
  alte.length = 0;
  viele.length = 0;
}

// ── 2d) An answer already on its way when „Zurückholen" is pressed (2780) ──
// It was asked before the way back: a delta from the old watermark, or a full
// state filtered against the old choice. It does not bring the widened row.
// Ending the fetch on it would clear „wird geholt" and set the watermark the
// way back just dropped — the place looks finished, nothing arrives.
{
  const seqOf = (peer) => JSON.parse(store.get("aregoland_sync_peer_seq") ?? "{}")[peer];
  beginRestoreChoice();
  saveRestoreChoice(["people", "chats", "calendar", "tasks", "money", "cloud", "circles", "other"], null, NOW);
  completeRestore();
  store.delete("aregoland_sync_peer_seq");
  ok("Aufbau: Holen fürs Tagebuch", widenRestoreChoice(["diary"], null, NOW + DAY));
  const ask = requestRestoreFilter()?.ask;
  ok("die Anfrage trägt den Stempel dieses Holens", typeof ask === "string" && ask.length > 0);
  const fetching = () => heldBackRows().find((r) => r.id === "diary")?.state === "fetching";
  const empty = { pots: {}, ts: iso(NOW) };
  await applySyncState({ type: "sync_state", full: false, maxSeq: 120, answers: null, ...empty }, "handy-3");
  ok("Delta von vorher: „wird geholt“ bleibt", fetching() && getRestorePhase() === "chosen");
  ok("… und der Merker bleibt fallen gelassen", seqOf("handy-3") === undefined);
  await applySyncState({ type: "sync_state", full: true, maxSeq: 121, answers: null, ...empty }, "handy-3");
  ok("Voll-Stand gegen die alte Wahl: bleibt auch", fetching() && seqOf("handy-3") === undefined);
  await applySyncState({ type: "sync_state", full: true, maxSeq: 122, answers: "ein-anderes-holen", ...empty }, "handy-3");
  ok("Antwort auf ein früheres Holen: bleibt auch", fetching());
  await applySyncState({ type: "sync_state", full: false, maxSeq: 123, ...empty }, "handy-4");
  ok("Delta eines Geschwisters auf altem Stand: bleibt auch", fetching() && seqOf("handy-4") === undefined);
  await applySyncState({ type: "sync_state", full: true, maxSeq: 124, answers: ask, ...empty }, "handy-3");
  ok("die gefragte Antwort beendet das Holen", !fetching() && getRestorePhase() === "done");
  ok("… und setzt den Merker", seqOf("handy-3") === 124);
  ok("… danach trägt keine Anfrage mehr einen Stempel", requestRestoreFilter() === null);

  widenRestoreChoice(["world"], null, NOW + 2 * DAY);
  ok("Aufbau: noch ein Holen", heldBackRows().find((r) => r.id === "world")?.state === "fetching");
  await applySyncState({ type: "sync_state", full: true, maxSeq: 125, ...empty }, "handy-4");
  ok("Voll-Stand eines Geschwisters auf altem Stand beendet es wie vor 2780", getRestorePhase() === "done");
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
