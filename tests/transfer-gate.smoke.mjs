// Smoke-Test für die gemeinsame Übertragungs-Schleuse (src/app/lib/transfer-gate.ts).
//
// Warum es diesen Test gibt: Die Schleuse entscheidet, WER von allen laufenden
// Übertragungen als Nächstes ein Stück senden darf und WIE SCHNELL. Beides sieht
// man einer Datei nicht an — geht der Vorrang verloren, kommt das Chat-Foto
// trotzdem an, nur eben erst nach der Sicherung. Genau die „leise kaputt"-Klasse.
//
// Abgesichert (reine Kern-Logik, ohne Browser, mit gestellter Uhr):
//   • Vorrang: ein Hintergrund-Stück weicht zurück, solange oben etwas läuft,
//     und kommt durch, sobald oben Schluss ist (das „Chat überholt Sicherung")
//   • Gleichrangige bremsen sich NICHT gegenseitig
//   • Verhungerungs-Schutz: nach STARVATION_MS darf das Hintergrund-Stück auch
//     dann durch, wenn oben weiter gearbeitet wird
//   • Tempo: der Token-Bucket bremst, unbegrenzt bremst nicht — je Richtung
//     ein eigener Topf
//   • Einstellungen: Vorgaben, Überschreiben, Zurücksetzen, Unsinn in der Ablage
//   • throughTransferGate gibt den Platz auch im Fehlerfall frei
//
// Läuft als:  npx tsx tests/transfer-gate.smoke.mjs

import assert from "node:assert";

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
globalThis.addEventListener ??= () => {};
globalThis.removeEventListener ??= () => {};
globalThis.dispatchEvent ??= () => true;

const {
  DEFAULT_PRIORITY,
  STARVATION_MS,
  TRANSFER_KINDS,
  createTransferGate,
  getTransferPriorities,
  getTransferPriority,
  getTransferRateLimit,
  setTransferPriority,
  setTransferRateLimit,
  throughTransferGate,
} = await import("../src/app/lib/transfer-gate.ts");

/** Gestellte Uhr: `sleep` schiebt die Zeit vor, statt wirklich zu warten. */
function fakeClock() {
  let t = 0;
  return {
    now: () => t,
    sleep: async (ms) => { t += ms; },
    get time() { return t; },
  };
}

/** Lässt alle fälligen Microtasks durchlaufen. */
const settle = async () => { for (let i = 0; i < 50; i++) await Promise.resolve(); };

// ── Vorrang: Hintergrund weicht zurück, Sofort läuft durch ─────────────────
{
  const clock = fakeClock();
  const gate = createTransferGate({
    now: clock.now,
    sleep: clock.sleep,
    priorityOf: (kind) => (kind === "menschen" ? "sofort" : "hintergrund"),
    rateLimit: () => null,
  });

  const chat = gate.enter("menschen", "send");
  const backup = gate.enter("sicherung", "send");

  let backupDurch = false;
  const wartend = backup.bytes(1024).then(() => { backupDurch = true; });
  await settle();
  assert.strictEqual(backupDurch, false, "Hintergrund wartet, solange oben etwas läuft");

  // Das Chat-Stück selbst wartet auf niemanden.
  let chatDurch = false;
  await chat.bytes(1024).then(() => { chatDurch = true; });
  assert.strictEqual(chatDurch, true, "Sofort wartet nie auf Hintergrund");
  assert.strictEqual(backupDurch, false, "… und der Hintergrund wartet weiter");

  chat.done();
  await wartend;
  assert.strictEqual(backupDurch, true, "ist oben Schluss, kommt der Hintergrund dran");
  assert.ok(clock.time < STARVATION_MS, "geweckt, nicht ausgesessen");
  backup.done();
  assert.strictEqual(gate.activeCount("hintergrund"), 0, "done() gibt den Platz frei");
}

// ── Gleichrangige bremsen sich nicht ───────────────────────────────────────
{
  const clock = fakeClock();
  const gate = createTransferGate({
    now: clock.now,
    sleep: clock.sleep,
    priorityOf: () => "normal",
    rateLimit: () => null,
  });
  const a = gate.enter("kreis", "send");
  const b = gate.enter("kreis", "send");
  await a.bytes(4096);
  await b.bytes(4096);
  assert.strictEqual(clock.time, 0, "gleiche Klasse wartet nicht aufeinander");
  a.done();
  b.done();
}

// ── Verhungerungs-Schutz ───────────────────────────────────────────────────
{
  const clock = fakeClock();
  const gate = createTransferGate({
    now: clock.now,
    sleep: clock.sleep,
    priorityOf: (kind) => (kind === "menschen" ? "sofort" : "hintergrund"),
    rateLimit: () => null,
  });

  const dauerChat = gate.enter("menschen", "send"); // bleibt absichtlich offen
  const backup = gate.enter("sicherung", "send");

  await backup.bytes(1024); // darf NICHT ewig hängen
  assert.ok(
    clock.time >= STARVATION_MS,
    `nach ${STARVATION_MS} ms darf der Hintergrund durch (gewartet: ${clock.time} ms)`,
  );
  dauerChat.done();
  backup.done();
}

// ── Tempo: Deckel bremst, unbegrenzt nicht ─────────────────────────────────
{
  const clock = fakeClock();
  const gate = createTransferGate({
    now: clock.now,
    sleep: clock.sleep,
    priorityOf: () => "normal",
    rateLimit: () => 100 * 1024, // 100 KiB/s
  });
  const pass = gate.enter("cloud", "send");
  // Der Topf startet voll (256 KiB) — erst danach greift die Bremse.
  for (let i = 0; i < 8; i++) await pass.bytes(100 * 1024);
  pass.done();
  assert.ok(clock.time > 0, "der Deckel bremst wirklich");
  // 800 KiB bei 100 KiB/s: abzüglich des vollen Topfes ca. 5,4 s.
  assert.ok(clock.time >= 5000 && clock.time <= 6000, `Tempo plausibel (${clock.time} ms)`);
}
{
  const clock = fakeClock();
  const gate = createTransferGate({
    now: clock.now,
    sleep: clock.sleep,
    priorityOf: () => "normal",
    rateLimit: () => null,
  });
  const pass = gate.enter("cloud", "send");
  for (let i = 0; i < 8; i++) await pass.bytes(100 * 1024);
  pass.done();
  assert.strictEqual(clock.time, 0, "ohne Deckel bremst nichts");
}
{
  // Senden und Empfangen haben eigene Töpfe — der eine leert den anderen nicht.
  const clock = fakeClock();
  const gate = createTransferGate({
    now: clock.now,
    sleep: clock.sleep,
    priorityOf: () => "normal",
    rateLimit: () => 100 * 1024,
  });
  const hoch = gate.enter("cloud", "send");
  const runter = gate.enter("cloud", "receive");
  await hoch.bytes(200 * 1024);
  await runter.bytes(200 * 1024);
  hoch.done();
  runter.done();
  assert.strictEqual(clock.time, 0, "beide Richtungen starten mit vollem Topf");
}

// ── Einstellungen ──────────────────────────────────────────────────────────
{
  store.clear();
  assert.deepStrictEqual(
    getTransferPriorities(),
    DEFAULT_PRIORITY,
    "frisch: überall die Vorgabe",
  );
  assert.strictEqual(getTransferPriority("menschen"), "sofort", "Chat vorn");
  assert.strictEqual(getTransferPriority("sicherung"), "hintergrund", "Sicherung hinten");
  assert.strictEqual(getTransferRateLimit(), null, "frisch: unbegrenzt");

  setTransferPriority("cloud", "sofort");
  assert.strictEqual(getTransferPriority("cloud"), "sofort", "pro Kachel überschreibbar");
  assert.strictEqual(getTransferPriority("sicherung"), "hintergrund", "andere bleiben");

  // Auf die Vorgabe gesetzt = kein Eintrag mehr (die Ablage bleibt sauber).
  setTransferPriority("cloud", "hintergrund");
  assert.strictEqual(store.has("aregoland_transfer_priority"), false, "Vorgabe wird nicht gespeichert");
  setTransferPriority("kreis", "sofort");
  setTransferPriority("kreis", null);
  assert.strictEqual(getTransferPriority("kreis"), DEFAULT_PRIORITY.kreis, "null setzt zurück");

  // Unsinn in der Ablage erfindet keine Klasse.
  store.set("aregoland_transfer_priority", JSON.stringify({ menschen: "__proto__", quatsch: "sofort" }));
  assert.strictEqual(getTransferPriority("menschen"), "sofort", "unbekannte Klasse → Vorgabe");
  assert.deepStrictEqual(getTransferPriorities(), DEFAULT_PRIORITY, "unbekannte Art wird übergangen");
  store.set("aregoland_transfer_priority", "{kaputt");
  assert.deepStrictEqual(getTransferPriorities(), DEFAULT_PRIORITY, "kaputte Ablage → Vorgaben");

  setTransferRateLimit(2 * 1024 * 1024);
  assert.strictEqual(getTransferRateLimit(), 2 * 1024 * 1024, "Tempo gespeichert");
  setTransferRateLimit(null);
  assert.strictEqual(getTransferRateLimit(), null, "null = unbegrenzt");
  setTransferRateLimit(-5);
  assert.strictEqual(getTransferRateLimit(), null, "Unsinn = unbegrenzt");

  assert.strictEqual(TRANSFER_KINDS.length, Object.keys(DEFAULT_PRIORITY).length, "jede Art hat eine Vorgabe");
}

// ── throughTransferGate gibt auch im Fehlerfall frei ───────────────────────
{
  store.clear();
  await assert.rejects(
    () => throughTransferGate("cloud", "send", async () => { throw new Error("geplatzt"); }),
    /geplatzt/,
    "der Fehler kommt durch",
  );
  // Wäre der Platz nicht frei, würde das folgende Sofort-Stück ausgesessen.
  const clock = fakeClock();
  const gate = createTransferGate({ now: clock.now, sleep: clock.sleep, priorityOf: () => "normal", rateLimit: () => null });
  const pass = gate.enter("cloud", "send");
  await pass.bytes(1);
  pass.done();
  assert.strictEqual(gate.activeCount("normal"), 0, "nach done() ist nichts mehr aktiv");
}

// ── Verdrahtung: der Wolke-Motor geht WIRKLICH durch die Schleuse ──────────
//
// Die Prüfungen oben messen die Schleuse für sich. Sie wären auch dann grün,
// wenn kein einziger Übertragungsweg sie benutzte — genau der Fehler, um den es
// bei 894 geht. Hier läuft darum ein echter Upload des Motors
// (`cloud-transfer-engine.ts`) durch die EINE Schleuse der App, gegen einen
// Test-Doppelgänger als Speicher-Anbieter:
//
//   1. Ein Haus-Anhang (`community` = sofort) hängt im Schreiben fest.
//   2. Ein Wolke-Upload (`cloud` = hintergrund) darf in dieser Zeit NICHT
//      losschreiben — er weicht zurück.
//   3. Sobald der Haus-Anhang durch ist, läuft der Wolke-Upload weiter.
//
// Das ist „Chat-Foto überholt die Sicherung" an der echten Verdrahtung.
{
  store.clear();
  const { uploadFile } = await import("../src/app/lib/cloud-transfer-engine.ts");

  const geschrieben = [];
  let haltHausAn;
  const hausHaengt = new Promise((resolve) => { haltHausAn = resolve; });

  const adapter = (name, warten) => ({
    kind: "custom-s3",
    capabilities: { resumableUpload: false, rangeDownload: false },
    async putWhole() {
      geschrieben.push(name);
      if (warten) await warten;
    },
    async getWhole() { return new Uint8Array(0); },
  });

  const daten = new Uint8Array(4096);
  const haus = uploadFile(adapter("haus", hausHaengt), "haus/anhang", daten, { kind: "community" });
  await settle();
  assert.deepStrictEqual(geschrieben, ["haus"], "der Haus-Anhang schreibt sofort los");

  const wolke = uploadFile(adapter("wolke"), "wolke/datei", daten, { kind: "cloud" });
  await settle();
  assert.deepStrictEqual(
    geschrieben,
    ["haus"],
    "solange der Haus-Anhang läuft, hält der Wolke-Upload sich zurück",
  );

  haltHausAn();
  await haus;
  await wolke;
  assert.deepStrictEqual(
    geschrieben,
    ["haus", "wolke"],
    "ist oben Schluss, läuft der Hintergrund-Upload weiter",
  );
}

console.log("transfer-gate.smoke.mjs: alle Prüfungen bestanden");
