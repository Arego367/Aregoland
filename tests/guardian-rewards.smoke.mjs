// 2944q/2944z — die Wochen-Belohnung eines Kind-Kontos setzt der Verwalter.
//
// Aras 2944q: „für ein Kind-Konto setzt ein ELTERNTEIL die Wochen-Belohnung,
// das Kind sieht sie nur." Aras 2944z: das gilt auch AB FSK 12 — die eine
// Ausnahme von 987 („ab 12 wirkt keine Verwalter-Einstellung mehr").
//
// Abgesichert (die Übernahme-Seite auf dem Kind-Gerät):
//   1. Strenges Lesen: nur `{enabled, preset, scheme}`; `ledger`, fremde
//      Felder, falsche Typen, unbekanntes Beispiel, eigenes Schema außerhalb
//      der Grenzen, übergroßer Text → nicht verstanden (nichts wird geklemmt).
//   2. Übernahme unter 12: angewendet, die festgeschriebenen Wochen des Kindes
//      bleiben, der Merker nennt den Verwalter; ein gleicher Wert meldet nichts.
//   3. Ungültiger Wert: „nicht verstanden", die Einstellung bleibt unberührt.
//   4. Ab 12: Belohnung wirkt weiter (nicht `ignored`), Sperre bleibt; jede
//      andere Kategorie endet wie bisher (Gegenprobe).
//   5. Sperre: ein Kind-Konto ist immer gesperrt (auch ohne Zustellung), ein
//      Erwachsener nie.
//   6. Ein unlesbares Belohnungs-Paket wird ab 12 noch aufgehoben, ein anderes nicht.
//   7. Spiegel (Verwalter-Seite): eine Rückmeldung des Kindes wird genauso
//      streng gelesen.
//   8. Beschriftung im Verlauf + die drei Texte stehen in de.json.
//
// Läuft als:  npx tsx tests/guardian-rewards.smoke.mjs

import { readFileSync } from "node:fs";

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
globalThis.CustomEvent = class { constructor(t, o) { this.type = t; this.detail = o?.detail; } };
globalThis.Event = globalThis.Event || class { constructor(t) { this.type = t; } };
globalThis.dispatchEvent = () => true;

const { applyGuardianSetting, GUARDIAN_SETTING_CATEGORIES, GUARDIAN_SAFE_STATE } = await import("../src/app/lib/guardian-settings.ts");
const { isGuardianLocked, guardianLockSetterId, isGuardianCategorySelfDetermined, GUARDIAN_LOCKS_KEY } =
  await import("../src/app/lib/guardian-locks.ts");
const { parseGuardianRewardSetting, guardianRewardPayload, loadRewardConfig, saveRewardConfig, REWARD_PRESETS } =
  await import("../src/app/lib/task-rewards.ts");
// 3897ad: the reward settings are card 5's, in the core's cards module.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const { keepUnreadableGuardianSetting, unreadableCategories } = await import("../src/app/lib/guardian-setting-unreadable.ts");
const { adoptReportedSetting, CHILD_GUARDIAN_SETTINGS_KEY } = await import("../src/app/lib/guardian-mirror.ts");
const { auditEntryLabelKey } = await import("../src/app/lib/child-audit-labels.ts");
const { saveFsk } = await import("../src/app/auth/fsk.ts");

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

const G1 = "guardian-eins";
const LEDGER = { weeks: [{ w: "2026-09-21", tasks: 9, days: 6, bonus: 5, goal: 6 }] };

function asChild(level) {
  store.clear();
  localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: "kind-1", is_child: true, guardians: [G1] }));
  saveFsk({ level, verified: level >= 6, verifiedAt: "2026-01-01T00:00:00.000Z", method: level === 6 ? "parent" : level >= 12 ? "eudi" : null });
  // Das Kind hat schon eine Woche festgeschrieben (seine eigene Geschichte).
  saveRewardConfig({ enabled: true, preset: "gentle", scheme: { ...REWARD_PRESETS.gentle }, ledger: LEDGER });
}

const CUSTOM = { enabled: true, preset: "custom", scheme: { weeklyBonus: 40, weeklyGoalDays: 5 } };

// ── 1. Strenges Lesen ───────────────────────────────────────────────────────
console.log("\n── Strenges Lesen ──");
{
  const g = parseGuardianRewardSetting(JSON.stringify({ enabled: false, preset: "push" }));
  ok(g && g.enabled === false && g.preset === "push" && g.scheme.weeklyBonus === REWARD_PRESETS.push.weeklyBonus,
    "benanntes Beispiel ohne Schema → kanonische Werte");
  const g2 = parseGuardianRewardSetting(JSON.stringify({ enabled: true, preset: "gentle", scheme: { weeklyBonus: 999, weeklyGoalDays: 1 } }));
  ok(g2 && g2.scheme.weeklyBonus === REWARD_PRESETS.gentle.weeklyBonus, "benanntes Beispiel: mitgeschicktes Schema zählt nicht");
  const c = parseGuardianRewardSetting(guardianRewardPayload(CUSTOM));
  ok(c && c.preset === "custom" && c.scheme.weeklyBonus === 40 && c.scheme.weeklyGoalDays === 5, "eigenes Schema in den Grenzen");
  const nein = {
    "mit ledger": { ...CUSTOM, ledger: LEDGER },
    "fremdes Feld": { ...CUSTOM, extra: 1 },
    "enabled kein Boolean": { ...CUSTOM, enabled: "true" },
    "unbekanntes Beispiel": { enabled: true, preset: "turbo" },
    "Bonus über der Grenze": { enabled: true, preset: "custom", scheme: { weeklyBonus: 501, weeklyGoalDays: 5 } },
    "Bonus negativ": { enabled: true, preset: "custom", scheme: { weeklyBonus: -1, weeklyGoalDays: 5 } },
    "Ziel 0 Tage": { enabled: true, preset: "custom", scheme: { weeklyBonus: 5, weeklyGoalDays: 0 } },
    "Ziel 8 Tage": { enabled: true, preset: "custom", scheme: { weeklyBonus: 5, weeklyGoalDays: 8 } },
    "Ziel keine ganze Zahl": { enabled: true, preset: "custom", scheme: { weeklyBonus: 5, weeklyGoalDays: 2.5 } },
    "eigenes ohne Schema": { enabled: true, preset: "custom" },
    "Liste statt Objekt": [CUSTOM],
  };
  for (const [name, v] of Object.entries(nein)) ok(parseGuardianRewardSetting(JSON.stringify(v)) === null, `abgelehnt: ${name}`);
  ok(parseGuardianRewardSetting("kein json") === null, "abgelehnt: kein JSON");
  ok(parseGuardianRewardSetting(JSON.stringify({ ...CUSTOM, pad: "x".repeat(600) })) === null, "abgelehnt: übergroß");
  ok(GUARDIAN_SETTING_CATEGORIES.includes("rewards"), "rewards ist eine Verwalter-Kategorie");
  ok(!Object.prototype.hasOwnProperty.call(GUARDIAN_SAFE_STATE, "rewards"), "kein „strengeres Ende“ — kein sicherer Zustand erfunden");
}

// ── 2. Übernahme unter 12 ───────────────────────────────────────────────────
console.log("\n── Übernahme unter 12 ──");
{
  asChild(6);
  const r = applyGuardianSetting("rewards", guardianRewardPayload(CUSTOM), G1);
  ok(r.applied && r.changed && !r.ignored && !r.unknown, "angewendet und als Änderung gemeldet");
  const cfg = loadRewardConfig();
  ok(cfg.preset === "custom" && cfg.scheme.weeklyBonus === 40 && cfg.scheme.weeklyGoalDays === 5, "Schema steht wie gesendet");
  ok(JSON.stringify(cfg.ledger) === JSON.stringify(LEDGER), "die festgeschriebenen Wochen des Kindes bleiben");
  ok(isGuardianLocked("rewards") && guardianLockSetterId("rewards", [G1, "g2"]) === G1, "gesperrt, der Merker nennt den Verwalter");
  const again = applyGuardianSetting("rewards", guardianRewardPayload(CUSTOM), G1);
  ok(again.applied && !again.changed, "gleicher Wert erneut: quittiert, keine Meldung");
}

// ── 3. Ungültiger Wert ──────────────────────────────────────────────────────
console.log("\n── Ungültiger Wert ──");
{
  asChild(6);
  const before = localStorage.getItem("aregoland_reward_config");
  const r = applyGuardianSetting("rewards", JSON.stringify({ ...CUSTOM, ledger: { weeks: [] } }), G1);
  ok(!r.applied && r.unknown, "mit ledger: nicht verstanden");
  const r2 = applyGuardianSetting("rewards", JSON.stringify({ enabled: true, preset: "custom", scheme: { weeklyBonus: 10000, weeklyGoalDays: 5 } }), G1);
  ok(!r2.applied && r2.unknown, "Bonus außerhalb der Grenze: nicht verstanden (nicht geklemmt)");
  ok(localStorage.getItem("aregoland_reward_config") === before, "die Einstellung bleibt unberührt");
  ok(localStorage.getItem(GUARDIAN_LOCKS_KEY) === null, "und kein Merker");
}

// ── 4. Ab FSK 12 (Aras 2944z) ───────────────────────────────────────────────
console.log("\n── Ab FSK 12 ──");
{
  asChild(12);
  ok(!isGuardianCategorySelfDetermined("rewards"), "rewards: das Kind bestimmt NICHT selbst");
  ok(isGuardianCategorySelfDetermined("language"), "Gegenprobe: language endet ab 12");
  const r = applyGuardianSetting("rewards", guardianRewardPayload({ enabled: false, preset: "pointsOnly", scheme: REWARD_PRESETS.pointsOnly }), G1);
  ok(r.applied && r.changed && !r.ignored, "Belohnung wirkt ab 12 weiter");
  ok(loadRewardConfig().enabled === false && loadRewardConfig().preset === "pointsOnly", "Wert steht");
  ok(JSON.stringify(loadRewardConfig().ledger) === JSON.stringify(LEDGER), "Wochen bleiben auch hier");
  ok(isGuardianLocked("rewards"), "Sperre hält über 12 hinaus");
  const lang = applyGuardianSetting("language", "en", G1);
  ok(lang.applied && lang.ignored, "Gegenprobe: Sprache ab 12 nur quittiert");
  ok(!isGuardianLocked("language"), "Gegenprobe: Sprache ab 12 nicht gesperrt");
  saveFsk({ level: 16, verified: true, verifiedAt: "2026-01-01T00:00:00.000Z", method: "eudi" });
  ok(isGuardianLocked("rewards"), "auch mit 16 gesperrt");
}

// ── 5. Sperre ohne Zustellung / Erwachsener ─────────────────────────────────
console.log("\n── Sperre ──");
{
  asChild(0);
  ok(isGuardianLocked("rewards"), "Kind-Konto ohne jede Zustellung: Belohnung gesperrt (nur der Verwalter stellt sie ein)");
  store.clear();
  localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: "erwachsen-1" }));
  saveFsk({ level: 18, verified: true, verifiedAt: "2026-01-01T00:00:00.000Z", method: "eudi" });
  ok(!isGuardianLocked("rewards"), "Erwachsener: nie gesperrt");
}

// ── 6. Unlesbares Paket ab 12 ───────────────────────────────────────────────
console.log("\n── Unlesbares Paket ab 12 ──");
{
  asChild(12);
  keepUnreadableGuardianSetting("rewards", G1, "2026-10-07T10:00:00.000Z", { type: "child_settings_update", kategorie: "rewards" });
  keepUnreadableGuardianSetting("world", G1, "2026-10-07T10:00:00.000Z", { type: "child_settings_update", kategorie: "world" });
  ok(unreadableCategories().includes("rewards"), "rewards wird ab 12 für die neue App aufgehoben");
  ok(!unreadableCategories().includes("world"), "Gegenprobe: world ab 12 nicht");
}

// ── 7. Spiegel beim Verwalter ───────────────────────────────────────────────
console.log("\n── Spiegel ──");
{
  store.clear();
  localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: G1 }));
  // Stempel aus der Vergangenheit — einer in der Zukunft wird bewusst nicht übernommen (2949).
  const at1 = new Date(Date.now() - 60_000).toISOString();
  const at2 = new Date(Date.now() - 30_000).toISOString();
  ok(adoptReportedSetting("kind-1", "rewards", guardianRewardPayload(CUSTOM), at1), "Rückmeldung des Kindes wird übernommen");
  const held = JSON.parse(localStorage.getItem(CHILD_GUARDIAN_SETTINGS_KEY) ?? "{}")["kind-1"];
  ok(held?.rewards?.preset === "custom" && held.rewards.scheme.weeklyBonus === 40 && held.rewards.ledger === undefined, "Spiegel hält den Wert ohne Wochen");
  ok(!adoptReportedSetting("kind-1", "rewards", JSON.stringify({ ...CUSTOM, ledger: LEDGER }), at2),
    "eine Rückmeldung mit Wochen wird nicht übernommen");
}

// ── 8. Beschriftung + Texte ─────────────────────────────────────────────────
console.log("\n── Texte ──");
{
  ok(auditEntryLabelKey("rewards", "update") === "settings.childAuditKindRewards", "Verlaufs-Beschriftung");
  const de = JSON.parse(readFileSync("src/i18n/locales/de.json", "utf8"));
  ok(typeof de.settings?.childAuditKindRewards === "string", "de: settings.childAuditKindRewards");
  ok(typeof de.settings?.guardianLock?.rewards === "string", "de: settings.guardianLock.rewards");
  ok(typeof de.guardianNotice?.setting?.rewards === "string" && de.guardianNotice.setting.rewards.includes("{{who}}"), "de: guardianNotice.setting.rewards mit {{who}}");
  const src = readFileSync("src/app/components/settings/CalendarSettingsTab.tsx", "utf8");
  ok(src.includes('<GuardianLockNotice kategorie="rewards"') && src.includes("useGuardianLock('rewards')"), "Alltag-Einstellungen: Kasten + Sperre an der Belohnung");
}

console.log(failed === 0 ? "\n✅ alle Tests grün" : `\n❌ ${failed} Test(s) rot`);
process.exit(failed ? 1 : 0);
