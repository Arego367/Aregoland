// Aufgabe 717 (Welle A) — Smoke-Test für den gemeinsamen Daten-Verteiler
// (`src/app/lib/sync-engine.ts`).
//
// Wie die anderen Sync-Smokes bildet dieser Test die REINE Spezifikation
// eigenständig nach (der Modul-Code hängt an TS + @/-Alias + localStorage) und
// prüft die Kern-Regeln: Änderungs-Historie (monotone Sequenz, neuester Stand pro
// Eintrag, Horizont), Delta-Auswahl („was kam seit X?" inkl. Voll-Stand-Fallback
// und Remove-Erkennung), LWW-Annahme-Regel und die Outbox-Einstufung der neuen
// Wire-Ereignisse. Bricht die Spezifikation, bricht dieser Test.
//
// Lauf:  node tests/sync-engine.smoke.mjs

let failed = false;
const expect = (label, actual, expected) => {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) {
    console.error(`X ${label}\n  erwartet: ${e}\n  bekommen: ${a}`);
    failed = true;
  } else {
    console.log(`OK ${label}`);
  }
};

// ── Nachbau der reinen Engine-Regeln (Spiegel von sync-engine.ts) ─────────────

// Historie: `${pot} ${id}` → { s: Sequenz, o: Geräte-NAME }; start = Horizont.
const makeHistory = (now) => ({ seq: now, start: now, entries: {} });
const nextSeq = (h, now) => (h.seq = Math.max(h.seq + 1, now));
const recordHistory = (h, pot, id, origin, now, cap = 4000, pruneTo = 3000) => {
  h.entries[`${pot} ${id}`] = { s: nextSeq(h, now), o: origin };
  const keys = Object.keys(h.entries);
  if (keys.length > cap) {
    const sorted = keys.sort((a, b) => h.entries[a].s - h.entries[b].s);
    const drop = sorted.slice(0, keys.length - pruneTo);
    for (const k of drop) delete h.entries[k];
    h.start = h.entries[sorted[drop.length]]?.s ?? h.seq;
  }
};

// Delta-Auswahl: seit `since` — null/vor dem Horizont → Voll-Stand.
const buildStateSince = (h, since, itemsByKey) => {
  if (since === null || since < h.start) return { full: true };
  const upserts = [];
  const removes = [];
  for (const [key, entry] of Object.entries(h.entries)) {
    if (entry.s <= since) continue;
    if (itemsByKey[key] !== undefined) upserts.push(key);
    else removes.push(key);
  }
  return { full: false, upserts: upserts.sort(), removes: removes.sort() };
};

// LWW-Annahme: fehlender Stempel zählt als Epoche, Gleichstand → Bestand bleibt.
const ts = (u) => (u ? Date.parse(u) || 0 : 0);
const lwwAccepts = (existingAt, incomingAt) => ts(existingAt) < ts(incomingAt);

// Lösch-Notiz: Notiz nicht älter als der Eintrag → Wiederbelebung abgelehnt.
const isResurrection = (tombAt, recordTs) => tombAt > 0 && tombAt >= recordTs;

// Outbox-Einstufung (device-sync-outbox.ts): flüchtig vs. persistent + Dedupe-Key.
const isTransient = (ev) =>
  ev.type === "sync_state" ||
  ev.type === "sync_state_request" ||
  (ev.type === "sync_change" && ev.vol === true) ||
  ev.type === "backup_manifest_request" ||
  ev.type === "backup_manifest";
const outboxKey = (ev) =>
  ev.type === "sync_change" ? `sync_change:${ev.pot}:${ev.id}` : `${ev.type}:`;

// ── 1) Historie: monoton, neuester Stand pro Eintrag, Geräte-NAME ─────────────
{
  const h = makeHistory(1000);
  recordHistory(h, "task", "t1", "Handy", 1000);
  const s1 = h.entries["task t1"].s;
  recordHistory(h, "task", "t2", "PC", 1000);
  const s2 = h.entries["task t2"].s;
  recordHistory(h, "task", "t1", "PC", 1000); // t1 erneut → NUR neuester Stand bleibt
  const s3 = h.entries["task t1"].s;
  expect("Sequenz steigt streng monoton", s1 < s2 && s2 < s3, true);
  expect("pro Topf+ID nur der neueste Stand", Object.keys(h.entries).length, 2);
  expect("Historie trägt den Geräte-NAMEN (nicht die ID)", h.entries["task t1"].o, "PC");
  expect("Uhr-Sprung nach vorn wird übernommen", nextSeq(h, 99999) >= 99999, true);
}

// ── 2) Delta-Auswahl: nur Neueres, Removes erkannt, Voll-Stand-Fallback ───────
{
  const h = makeHistory(1000);
  recordHistory(h, "task", "t1", "A", 1000);
  const cut = h.seq; // Frager kennt alles bis hier
  recordHistory(h, "task", "t2", "A", 1000);
  recordHistory(h, "contact", "c1", "A", 1000); // c1 wurde danach GELÖSCHT
  const items = { "task t1": 1, "task t2": 1 /* contact c1 fehlt im Bestand */ };
  expect("seit X: nur die 2 neueren Einträge", buildStateSince(h, cut, items), {
    full: false,
    upserts: ["task t2"],
    removes: ["contact c1"],
  });
  expect("seit nie (null) → Voll-Stand", buildStateSince(h, null, items), { full: true });
  expect("vor dem Horizont → Voll-Stand", buildStateSince(h, h.start - 1, items), { full: true });
  expect("auf dem neuesten Stand → leeres Delta", buildStateSince(h, h.seq, items), {
    full: false, upserts: [], removes: [],
  });
}

// ── 3) Historie-Deckel: Älteste fallen raus, Horizont rückt vor ───────────────
{
  const h = makeHistory(0);
  // Deckel 10 / Eindampfen auf 8: beim 11. Eintrag wird auf 8 gestutzt, der 12.
  // kommt danach dazu → 9 Einträge, nie mehr als der Deckel.
  for (let i = 0; i < 12; i++) recordHistory(h, "p", `id${i}`, "A", 0, 10, 8);
  expect("Deckel greift (12 Einträge → 9, nie über 10)", Object.keys(h.entries).length, 9);
  const oldestKept = Math.min(...Object.values(h.entries).map((e) => e.s));
  expect("Horizont = ältester verbliebener Eintrag", h.start, oldestKept);
  expect("Anfrage unter dem Horizont → Voll-Stand", buildStateSince(h, h.start - 1, {}).full, true);
}

// ── 4) LWW-Annahme-Regel ──────────────────────────────────────────────────────
expect("jünger gewinnt", lwwAccepts("2026-01-01T00:00:00Z", "2026-01-02T00:00:00Z"), true);
expect("älter verliert", lwwAccepts("2026-01-02T00:00:00Z", "2026-01-01T00:00:00Z"), false);
expect("Gleichstand → Bestand bleibt", lwwAccepts("2026-01-01T00:00:00Z", "2026-01-01T00:00:00Z"), false);
expect("fehlender Bestands-Stempel (Epoche) verliert immer", lwwAccepts("", "2026-01-01T00:00:00Z"), true);

// ── 5) Lösch-Notiz-Regel (Lösch-Bias bei Gleichstand) ─────────────────────────
expect("Notiz jünger als Eintrag → abgelehnt", isResurrection(2000, 1000), true);
expect("Gleichstand → Löschung gewinnt", isResurrection(2000, 2000), true);
expect("Eintrag jünger als Notiz → angenommen", isResurrection(2000, 3000), false);
expect("keine Notiz → angenommen", isResurrection(0, 1000), false);

// ── 6) Outbox-Einstufung der Wire-Ereignisse ──────────────────────────────────
expect("sync_change ist persistent", isTransient({ type: "sync_change", pot: "task", id: "t1" }), false);
expect("sync_change mit vol=true ist flüchtig (Datei-Bytes)", isTransient({ type: "sync_change", pot: "chat_message", id: "m1", vol: true }), true);
expect("sync_state ist flüchtig", isTransient({ type: "sync_state" }), true);
expect("sync_state_request ist flüchtig", isTransient({ type: "sync_state_request" }), true);
expect("Dedupe-Key = Topf + ID", outboxKey({ type: "sync_change", pot: "task", id: "t1" }), "sync_change:task:t1");

if (failed) { console.error("\nFEHLGESCHLAGEN"); process.exit(1); }
console.log("\nAlle Daten-Verteiler-Checks bestanden.");
