/**
 * Migration (Aufgabe 1066): localStorage-Keys/Properties mit deutschen Bestandteilen
 * einmalig auf englische Pendants umschreiben. Liest alte Keys, schreibt neue, löscht alte.
 *
 * Idempotent — bei zweitem Lauf existieren die alten Keys nicht mehr.
 *
 * 7185: called by `start-migrations.ts`, never at import. The core's chunk
 * stands on the foundation chunk this file lies in, so at import the core had
 * not run yet: every question here threw, the catch kept it silent, and the
 * clean-up never ran in a built app.
 */

import { dropLocal, readLocal, localKey, localWriteFailure } from "@/app/lib/local-store";
import { actCard, CoreCard, queryCard } from "@/app/lib/core/app-core";

// 4928h: what is renamed, swept and removed — and when — is the core's (card 4
// part `legacy`); the old keys are declared nowhere any more, so their reads
// and removals by name stay here.
function legacyAsk<T>(question: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.Account, { legacy: question });
}
function legacyAct<T>(action: Record<string, unknown>): T {
  return actCard<T>(CoreCard.Account, { legacy: action });
}

interface LegacyPlan { renameFrom: string; renameTo: string; sweepPrefix: string; dropRaw: string[]; dropDoor: string[] }

/** All of this file's renames and clean-ups; the core must stand. */
export function migrateLegacyStorage(): void {
  const plan = legacyAsk<LegacyPlan>({ q: "plan" });
  migrateLegacyStorageKeys(plan);
  dropChatBackgroundChoices(plan);
  dropDeadKeys(plan);
}

function migrateLegacyStorageKeys(plan: LegacyPlan): void {
  try {
    // 2117 / 2943: the old key goes only once the value really lies under the new one.
    const old = readLocal(plan.renameFrom);
    const { dropOld } = legacyAct<{ dropOld: boolean }>({ op: "rename", old, refused: localWriteFailure(plan.renameTo) !== null });
    if (dropOld) localStorage.removeItem(plan.renameFrom);
    legacyAct<null>({ op: "identity" });
  } catch { /* ignore */ }
}

/**
 * Die Hintergrund-Vorlagen des Chats sind entfallen — der Chat-Hintergrund
 * kommt jetzt überall aus dem Erscheinungsbild. Die früher pro Unterhaltung
 * gespeicherte Wahl (`aregoland_chatbg_<roomId>`) liest niemand mehr; sie hier
 * einmalig wegräumen, damit sie nicht als Karteileiche liegen bleibt und in die
 * Sicherung wandert. Idempotent — beim zweiten Lauf ist nichts mehr zu tun.
 */
// 2943 (G LOW 10): this sweep walked ALL of localStorage at every start.
// Nothing writes `aregoland_chatbg_*` any more, so one finished sweep is
// enough; the marker says it ran. If the marker cannot be written (full
// device), the sweep simply runs again next start — as before.
// Declared for the store's reach list; the core reads and writes it.
void localKey("aregoland_legacy_chatbg_swept", {
  stays: "marker",
  why: "Merker, dass die einmalige Räumung alter Chat-Hintergründe auf diesem Gerät gelaufen ist.",
});

function dropChatBackgroundChoices(plan: LegacyPlan): void {
  try {
    if (!legacyAsk<boolean>({ q: "sweep" })) return;
    // Erst sammeln, dann löschen: `localStorage.key(i)` rutscht sonst, weil
    // sich der Index beim Entfernen live verschiebt.
    const stale: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k?.startsWith(plan.sweepPrefix)) stale.push(k);
    }
    for (const k of stale) localStorage.removeItem(k);
    legacyAct<null>({ op: "swept" });
  } catch { /* ignore */ }
}

/**
 * Die Sicherheitsnummern-Bestätigung ist entfallen (Aras-Linie: die Arego-ID IST
 * der Fingerabdruck des Schlüssels, ein Abgleich von Hand legt nichts drauf);
 * safety-number.ts and contact-verification.ts are deleted (4.46).
 * Der Topf `aregoland_contact_verifications` hat weder Schreiber noch Leser mehr;
 * auf Bestandsgeräten liegen dort noch Einträge aus der Zeit mit Oberfläche. Hier
 * einmalig wegräumen, damit sie nicht als Karteileiche in die Sicherung wandern.
 * Idempotent — beim zweiten Lauf ist nichts mehr zu tun.
 */

/**
 * 1135: Der festverdrahtete „Aregoland Official"-Raum ist raus. Seine
 * Kachel-Reihenfolge (`aregoland_official_tiles`) hat weder Schreiber noch
 * Leser mehr; auf Bestandsgeräten liegt sie noch. Hier einmalig wegräumen,
 * damit sie nicht als Karteileiche liegen bleibt und in die Sicherung wandert.
 * Idempotent — beim zweiten Lauf ist nichts mehr zu tun.
 */

/**
 * 2990: Die Stufen-Bitte des Kindes ist entfallen — der Verwalter setzt nur 0
 * oder 6, ab 12 schaltet das Kind selbst frei. Der Eingang dafür auf dem
 * Verwalter-Gerät (`aregoland_parent_fsk_inbox`) hat weder Schreiber noch Leser
 * mehr; eine dort noch liegende Bitte wird hier einmalig weggeräumt — durch
 * die Speicher-Tür (`dropLocal`), denn ein vom Speicher abgewiesener Wert liegt
 * auf dem Brett, das ein rohes `removeItem` nicht sieht (2912x).
 * Idempotent — beim zweiten Lauf ist nichts mehr zu tun.
 */

/**
 * 3023: Ab 12 geht kein Hinweis über ein Kind mehr an seine Verwalter (Aras
 * 3022 Q27). Die beiden Protokolle auf dem Verwalter-Gerät, die NUR Hinweise
 * über ein Kind ab 12 hielten — seine Entscheidungen über Kontakt-Anfragen
 * (`aregoland_child_decision_log`, 343d) und seine Kalender-Abos
 * (`aregoland_child_calendar_log`, 154l) —, haben weder Schreiber noch Leser
 * mehr. Was dort noch liegt, ist genau das, was der Verwalter nicht mehr sehen
 * soll; es geht hier einmalig, durch die Speicher-Tür wie oben.
 * Idempotent — beim zweiten Lauf ist nichts mehr zu tun.
 */

/**
 * 3404 (Aras 3404f): Ein Kind ist in keinem Haus mehr erkennbar. Die Kind-
 * Markierung des Raum-Managers (`aregoland_child_in_space`, früher
 * `aregoland_kind_in_raum` — mit Kinder- und Verwalter-Namen) und der Merker
 * des `is_child`-Nachtrags (`aregoland_is_child_backfill_done`) haben weder
 * Schreiber noch Leser mehr; sie gehen hier einmalig, durch die Speicher-Tür.
 * Ein gespeichertes `is_child` an Haus-Mitgliedern fällt in `loadSpaces`.
 * Idempotent — beim zweiten Lauf ist nichts mehr zu tun.
 */
// 4928h: the names above stand in the core's plan (card 4 part `legacy`):
// first those removed as they lie, then those removed through the store's door.
function dropDeadKeys(plan: LegacyPlan): void {
  for (const k of plan.dropRaw) {
    try { localStorage.removeItem(k); } catch { /* ignore */ }
  }
  for (const k of plan.dropDoor) dropLocal(k);
}
