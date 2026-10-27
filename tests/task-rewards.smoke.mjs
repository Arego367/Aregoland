// Smoke-Test für die Belohnung erledigter Alltag-Aufgaben (src/app/lib/task-rewards.ts).
//
// Abgesichert:
//   • normalizeRewardConfig: benannte Beispiele bekommen kanonische Werte,
//     „custom" wird geklemmt, unbekanntes Beispiel → Standard, enabled-Default.
//   • rewardActivityByDay: einmalige (completedAt, lokaler Tag) + wiederkehrende
//     (completedDates) Erledigungen; Unter-Aufgaben zählen nicht doppelt;
//     geteilte Aufgabe zählt über den EIGENEN Mitglieds-Status; offene zählen nicht.
//   • mondayOf: Wochenanfang (Mo) zeitzonen-unabhängig.
//   • computeReward: Punkte = Aufgaben + Wochen-Bonus; Ziel 6/7 (nicht 7/7);
//     Wochen-Serie mit Karenz für die laufende Woche; „Nur Punkte" (Bonus 0).
//
// Läuft als:  TZ=Europe/Berlin npx tsx tests/task-rewards.smoke.mjs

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
const listeners = new Map();
globalThis.addEventListener = (t, fn) => { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(fn); };
globalThis.removeEventListener = (t, fn) => { listeners.get(t)?.delete(fn); };
globalThis.dispatchEvent = (ev) => { for (const fn of listeners.get(ev.type) ?? []) fn(ev); return true; };
globalThis.CustomEvent = class CustomEvent extends Event {
  constructor(type, init) { super(type); this.detail = init?.detail; }
};

const {
  normalizeRewardConfig, REWARD_PRESETS, DEFAULT_REWARD_CONFIG, REWARD_MAX_WEEKLY_BONUS,
  rewardActivityByDay, mondayOf, computeReward,
  settleRewardLedger, normalizeLedger, mergeRewardLedgers, REWARD_LEDGER_MAX_WEEKS,
  saveRewardConfig, loadRewardConfig, settleRewardWeeks,
} = await import("../src/app/lib/task-rewards.ts");
await (await import("../src/app/lib/core/app-core.ts")).whenCards();

let failures = 0;
function check(name, cond) {
  console.log(`  ${cond ? "✓" : "✗"} ${name}`);
  if (!cond) failures++;
}

// ── 1) Konfiguration säubern ─────────────────────────────────────────────────
console.log("normalizeRewardConfig");
{
  const gentle = normalizeRewardConfig({ preset: "gentle", scheme: { weeklyBonus: 999, weeklyGoalDays: 1 } });
  check("benanntes Beispiel bekommt KANONISCHE Werte (ignoriert mitgeschickte scheme)",
    gentle.scheme.weeklyBonus === REWARD_PRESETS.gentle.weeklyBonus && gentle.scheme.weeklyGoalDays === REWARD_PRESETS.gentle.weeklyGoalDays);
  check("unbekanntes Beispiel → Standard-Beispiel", normalizeRewardConfig({ preset: "quatsch" }).preset === DEFAULT_REWARD_CONFIG.preset);
  const custom = normalizeRewardConfig({ preset: "custom", scheme: { weeklyBonus: 9999, weeklyGoalDays: 42 } });
  check("custom: Bonus auf Maximum geklemmt", custom.scheme.weeklyBonus === REWARD_MAX_WEEKLY_BONUS);
  check("custom: Wochenziel auf 7 geklemmt", custom.scheme.weeklyGoalDays === 7);
  const customLow = normalizeRewardConfig({ preset: "custom", scheme: { weeklyBonus: -5, weeklyGoalDays: 0 } });
  check("custom: Bonus nie negativ, Ziel min. 1", customLow.scheme.weeklyBonus === 0 && customLow.scheme.weeklyGoalDays === 1);
  check("enabled-Default = true bei fehlendem Feld", normalizeRewardConfig({ preset: "gentle" }).enabled === true);
  check("enabled = false bleibt erhalten", normalizeRewardConfig({ preset: "gentle", enabled: false }).enabled === false);
}

// ── 2) mondayOf ──────────────────────────────────────────────────────────────
console.log("mondayOf");
{
  check("Mittwoch 2026-06-17 → Mo 2026-06-15", mondayOf("2026-06-17") === "2026-06-15");
  check("Montag bleibt Montag", mondayOf("2026-06-15") === "2026-06-15");
  check("Sonntag 2026-06-21 → Mo 2026-06-15 (ISO-Woche)", mondayOf("2026-06-21") === "2026-06-15");
  check("Monatswechsel: Di 2026-07-01 → Mo 2026-06-29", mondayOf("2026-07-01") === "2026-06-29");
}

// ── 3) rewardActivityByDay ───────────────────────────────────────────────────
console.log("rewardActivityByDay");
{
  const ME = "AC-ME";
  const tasks = [
    // einmalig, erledigt → 1 am lokalen Erledigungstag (Berlin: 12Z = selber Tag)
    { id: "t1", status: "done", completedAt: "2026-06-15T12:00:00Z" },
    // einmalig, offen → zählt nicht
    { id: "t2", status: "open" },
    // wiederkehrend → Counter summieren (auch Mehrfach am Tag)
    { id: "t3", recurrence: "FREQ=DAILY", completedDates: { "2026-06-15": 2, "2026-06-16": 1 } },
    // Unter-Aufgabe (parentTaskId) → zählt NICHT eigenständig
    { id: "t4", parentTaskId: "t1", status: "done", completedAt: "2026-06-15T12:00:00Z" },
    // geteilt: mein Mitglieds-Status done → zählt; Master-status egal
    { id: "t5", status: "open", completedAt: "2026-06-16T12:00:00Z", invitedMembers: [{ deviceId: ME, name: "Ich", status: "done", updatedAt: "x" }] },
    // geteilt: mein Mitglieds-Status open → zählt nicht (obwohl anderer done)
    { id: "t6", status: "done", invitedMembers: [{ deviceId: "AC-OTHER", name: "X", status: "done", updatedAt: "x" }, { deviceId: ME, name: "Ich", status: "open", updatedAt: "x" }] },
    // geteilt + wiederkehrend: `completedDates` ist ein GETEILTER Counter (nicht
    // pro Person auftrennbar) → zählt gar nicht, sonst wären fremde Erledigungen
    // eigene Punkte (Befund D1).
    { id: "t7", recurrence: "FREQ=DAILY", completedDates: { "2026-06-16": 5 }, invitedMembers: [{ deviceId: ME, name: "Ich", status: "open", updatedAt: "x" }] },
  ];
  const a = rewardActivityByDay(tasks, ME);
  check("einmalig erledigt zählt am Erledigungstag", a["2026-06-15"] === 1 + 2); // t1 + t3(2)
  check("wiederkehrend Folgetag zählt", a["2026-06-16"] === 1 + 1); // t3(1) + t5
  check("Unter-Aufgabe zählt NICHT doppelt (kein extra Punkt)", (a["2026-06-15"] ?? 0) === 3);
  check("geteilte wiederkehrende Aufgabe zählt NICHT (geteilter Counter)", a["2026-06-16"] === 2);
  check("offene/fremde Aufgaben zählen nicht", a["2026-06-16"] === 2 && Object.keys(a).length === 2);
}

// ── 3b) shared task: my entry is found account-wide, not by this device id ──
console.log("rewardActivityByDay (account-wide)");
{
  const ME = "AC-ME";
  const MY_PHONE = "AC-ME-PHONE";
  const tasks = [
    // Invited under my other device's id, done there → my point on this device too.
    { id: "s1", status: "open", completedAt: "2026-06-17T12:00:00Z", invitedMembers: [{ deviceId: MY_PHONE, name: "Ich", status: "done", updatedAt: "x" }, { deviceId: "AC-OTHER", name: "X", status: "open", updatedAt: "x" }] },
    // Someone else's done entry never counts.
    { id: "s2", status: "open", completedAt: "2026-06-17T12:00:00Z", invitedMembers: [{ deviceId: "AC-OTHER", name: "X", status: "done", updatedAt: "x" }] },
  ];
  const a = rewardActivityByDay(tasks, ME, new Set([ME, MY_PHONE]));
  check("Erledigung unter meinem anderen Gerät zählt", a["2026-06-17"] === 1, a);
  const b = rewardActivityByDay(tasks, ME, new Set([ME]));
  check("ohne verknüpftes Gerät: nur fremd → nichts", b["2026-06-17"] === undefined, b);
  // Default (as DayView calls it): my linked devices from the device registry.
  localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: ME, displayName: "Ich" }));
  localStorage.setItem("aregoland_device_sync_known_devices", JSON.stringify([MY_PHONE]));
  const c = rewardActivityByDay(tasks, ME);
  check("Standard: verknüpfte eigene Geräte zählen mit", c["2026-06-17"] === 1, c);
  localStorage.removeItem("aregoland_identity");
  localStorage.removeItem("aregoland_device_sync_known_devices");
}

// ── 4) computeReward: Punkte, Wochenziel 6/7, Serie ──────────────────────────
console.log("computeReward");
{
  // Woche A (Mo 06-01): 6 aktive Tage → Ziel 6 erreicht
  // Woche B (Mo 06-08): 6 aktive Tage → erreicht
  // Woche C (Mo 06-15): 5 aktive Tage → NICHT erreicht (heute liegt drin, läuft noch)
  const activity = {};
  for (const d of ["06-01","06-02","06-03","06-04","06-05","06-06"]) activity[`2026-${d}`] = 1;
  for (const d of ["08","09","10","11","12","13"]) activity[`2026-06-${d}`] = 1;
  for (const d of ["15","16","17","18","19"]) activity[`2026-06-${d}`] = 1;

  const gentle = { weeklyBonus: 5, weeklyGoalDays: 6 };
  const r = computeReward(activity, gentle, "2026-06-19"); // Freitag der laufenden Woche C
  check("Aufgaben-Punkte = Anzahl Erledigungen (17)", r.taskPoints === 17 && r.totalTasks === 17);
  check("Wochen erreicht = 2 (A, B)", r.weeksMet === 2);
  check("Bonus-Punkte = 2 × 5", r.bonusPoints === 10);
  check("Gesamt = 17 + 10", r.totalPoints === 27);
  check("laufende Woche: 5 aktive Tage, Ziel 6, nicht erreicht", r.thisWeekActiveDays === 5 && r.thisWeekGoalDays === 6 && r.thisWeekMet === false);
  check("Serie = 2 (laufende, noch offene Woche bricht die Serie nicht — Karenz)", r.weekStreak === 2);
  check("heute-Zähler", r.todayCount === 1);

  // 6. aktiver Tag in Woche C ergänzt → laufende Woche erreicht → Serie 3
  const activity2 = { ...activity, "2026-06-20": 1 };
  const r2 = computeReward(activity2, gentle, "2026-06-20"); // Samstag, Ziel jetzt erreicht
  check("laufende Woche erreicht → Serie 3, weeksMet 3", r2.weekStreak === 3 && r2.weeksMet === 3);
  check("Ziel 6/7 zählt, nicht 7/7 (6 aktive Tage reichen)", r2.thisWeekMet === true);

  // Lücke bricht die Serie: Woche B fehlt komplett
  const gap = {};
  for (const d of ["06-01","06-02","06-03","06-04","06-05","06-06"]) gap[`2026-${d}`] = 1;
  for (const d of ["15","16","17","18","19","20"]) gap[`2026-06-${d}`] = 1;
  const rGap = computeReward(gap, gentle, "2026-06-20");
  check("Lücke (fehlende Woche) → Serie nur 1 (nur die aktuelle Kette)", rGap.weekStreak === 1 && rGap.weeksMet === 2);

  // „Nur Punkte" (Bonus 0): kein Wochen-Bonus, keine Serie
  const r3 = computeReward(activity2, { weeklyBonus: 0, weeklyGoalDays: 6 }, "2026-06-20");
  check("Nur Punkte: kein Bonus, keine Serie", r3.bonusPoints === 0 && r3.weeksMet === 0 && r3.weekStreak === 0 && r3.totalPoints === r3.taskPoints);

  // Zukunftstag (Uhr eines anderen Geräts vorgestellt) wird nicht mitgezählt
  const future = { "2026-06-20": 1, "2026-07-05": 5 };
  const rFuture = computeReward(future, gentle, "2026-06-20");
  check("Zukunftstag zählt nicht (Uhr-Skew)", rFuture.totalTasks === 1 && rFuture.todayCount === 1 && rFuture.weeksMet === 0);

  // Leer
  const rEmpty = computeReward({}, gentle, "2026-06-20");
  check("keine Aktivität → alles 0", rEmpty.totalPoints === 0 && rEmpty.weekStreak === 0 && rEmpty.todayCount === 0);
}

// ── 5) Festgeschriebene Wochen (2944d #22) ──────────────────────────────────
console.log("Festgeschriebene Wochen");
{
  const gentle = REWARD_PRESETS.gentle; // 5 / 6
  const push = REWARD_PRESETS.push; // 20 / 6
  // Woche A (01.–07.06.) erreicht, laufende Woche ab 15.06.
  const act = {};
  for (const d of ["01","02","03","04","05","06"]) act[`2026-06-${d}`] = 1;
  act["2026-06-15"] = 1;
  const today = "2026-06-16";
  const ledger = settleRewardLedger(act, gentle, today, undefined);
  check("Abschluss: vergangene Woche festgeschrieben, laufende nicht",
    ledger && ledger.weeks.length === 1 && ledger.weeks[0].w === "2026-06-01" && ledger.weeks[0].tasks === 6 && ledger.weeks[0].bonus === 5);
  check("zweiter Abschluss ohne Änderung → null", settleRewardLedger(act, gentle, today, ledger) === null);

  const base = computeReward(act, gentle, today, ledger);
  check("Stand wie live (7 Aufgaben + 5 Bonus)", base.totalPoints === 12 && base.weeksMet === 1);

  const pushed = computeReward(act, push, today, ledger);
  check("Schema-Wechsel ändert die abgeschlossene Woche NICHT (Bonus bleibt 5)", pushed.bonusPoints === 5 && pushed.totalPoints === 12);
  check("ohne Stand: alte Rechnung (Bonus 20 rückwirkend)", computeReward(act, push, today).bonusPoints === 20);

  const shrunk = { ...act };
  delete shrunk["2026-06-03"]; delete shrunk["2026-06-04"];
  const rShrunk = computeReward(shrunk, gentle, today, ledger);
  check("gelöschte Aufgaben nehmen keine Punkte/Bonus aus der alten Woche", rShrunk.totalPoints === 12 && rShrunk.weeksMet === 1);

  const grown = { ...act, "2026-06-07": 3 };
  const rGrown = computeReward(grown, gentle, today, ledger);
  check("nachgetragene Erledigung lässt die Woche wachsen", rGrown.totalTasks === 10);
  const ledger2 = settleRewardLedger(grown, gentle, today, ledger);
  check("… und wird beim nächsten Abschluss festgeschrieben (Schema bleibt)",
    ledger2 && ledger2.weeks[0].tasks === 9 && ledger2.weeks[0].days === 7 && ledger2.weeks[0].bonus === 5);

  check("Serie läuft über die festgeschriebene Woche", computeReward({ ...act, "2026-06-08": 1, "2026-06-09": 1, "2026-06-10": 1, "2026-06-11": 1, "2026-06-12": 1, "2026-06-13": 1 }, gentle, today, ledger).weekStreak === 2);

  const futureLedger = { weeks: [{ w: "2026-06-15", tasks: 50, days: 7, bonus: 500, goal: 1 }] };
  const rFut = computeReward(act, gentle, today, normalizeLedger(futureLedger));
  check("Eintrag für die laufende Woche (fremde Uhr) zählt nicht", rFut.totalPoints === 12);

  const dirty = normalizeLedger({ weeks: [
    { w: "2026-06-02", tasks: 5, days: 3, bonus: 5, goal: 6 }, // kein Montag
    { w: "x", tasks: 1 },
    { w: "2026-06-01", tasks: -4, days: 99, bonus: 9999, goal: 0 },
  ] });
  check("Säubern: nur Montage, Werte geklemmt",
    dirty.weeks.length === 1 && dirty.weeks[0].tasks === 0 && dirty.weeks[0].days === 7 && dirty.weeks[0].bonus === REWARD_MAX_WEEKLY_BONUS && dirty.weeks[0].goal === 1);

  const a = { weeks: [{ w: "2026-06-01", tasks: 6, days: 6, bonus: 5, goal: 6 }] };
  const b = { weeks: [{ w: "2026-06-01", tasks: 8, days: 5, bonus: 20, goal: 6 }, { w: "2026-06-08", tasks: 1, days: 1, bonus: 20, goal: 6 }] };
  const m = mergeRewardLedgers(a, b);
  check("Zusammenlegen: Vereinigung, je das Größere, kleinerer Bonus bei Konflikt",
    m.weeks.length === 2 && m.weeks[0].tasks === 8 && m.weeks[0].days === 6 && m.weeks[0].bonus === 5);
  const m2 = mergeRewardLedgers(b, a);
  check("Zusammenlegen ist symmetrisch", JSON.stringify(m) === JSON.stringify(m2));

  // Höchstzahl: älteste Wochen in die Summe
  const many = { weeks: [] };
  for (let i = 0; i < REWARD_LEDGER_MAX_WEEKS + 3; i++) {
    const dt = new Date(Date.UTC(2010, 0, 4 + 7 * i)); // 04.01.2010 = Montag
    many.weeks.push({ w: dt.toISOString().slice(0, 10), tasks: 6, days: 6, bonus: 5, goal: 6 });
  }
  const folded = normalizeLedger(many);
  check("Höchstzahl: 520 Einzelwochen, Rest in der Summe", folded.weeks.length === REWARD_LEDGER_MAX_WEEKS && folded.carry.tasks === 18 && folded.carry.bonusPoints === 15 && folded.carry.weeksMet === 3);
  const all = computeReward({}, gentle, "2026-06-16", folded);
  check("Summe zählt mit", all.totalTasks === 6 * (REWARD_LEDGER_MAX_WEEKS + 3) && all.weeksMet === REWARD_LEDGER_MAX_WEEKS + 3);

  // Speichern über die Einstellungs-Seite verliert den Stand nicht
  saveRewardConfig({ enabled: true, preset: "gentle", scheme: gentle });
  settleRewardWeeks(act, today);
  check("settleRewardWeeks schreibt den Stand", loadRewardConfig().ledger?.weeks.length === 1);
  saveRewardConfig({ enabled: true, preset: "push", scheme: push });
  const after = loadRewardConfig();
  check("Beispiel-Wechsel behält den Stand", after.preset === "push" && after.ledger?.weeks[0].bonus === 5);
  saveRewardConfig({ enabled: false, preset: "push", scheme: push });
  settleRewardWeeks({ ...act, "2026-06-08": 4 }, today);
  check("ausgeschaltet: nichts wird festgeschrieben", loadRewardConfig().ledger?.weeks.length === 1);
}

console.log(failures === 0 ? "\nAlle Belohnungs-Checks bestanden." : `\n${failures} Check(s) fehlgeschlagen.`);
process.exit(failures === 0 ? 0 : 1);
