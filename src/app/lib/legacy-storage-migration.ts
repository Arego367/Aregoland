/**
 * Migration (Aufgabe 1066): localStorage-Keys/Properties mit deutschen Bestandteilen
 * einmalig auf englische Pendants umschreiben. Liest alte Keys, schreibt neue, löscht alte.
 *
 * Wird beim Import als Side-Effect ausgeführt. Idempotent — bei zweitem Lauf
 * existieren die alten Keys nicht mehr.
 */

import { writeLocal, movedLocalKey, dropLocal, readLocal, localKey, localWriteFailure } from "@/app/lib/local-store";
import { IDENTITY_STORAGE_KEY } from "@/app/auth/identity";
(function migrateLegacyStorageKeys() {
  try {
    const renameKey = (oldKey: string, newKey: string) => {
      const v = readLocal(oldKey);
      if (v === null) return;
      // 2117: the old key goes only once the value REALLY lies under the new
      // one — otherwise it stays, and the next start tries again.
      // 2943: `readLocal` also sees the catch-up shelf — a new key that only
      // lies THERE (refused on a full device) still has to be written here.
      const newLies = readLocal(newKey) !== null && localWriteFailure(newKey) === null;
      if (!newLies && !writeLocal(movedLocalKey(newKey), v)) return;
      localStorage.removeItem(oldKey);
    };
    renameKey('aregoland_verwalter_approved', 'aregoland_guardian_approved');
    const idRaw = readLocal('aregoland_identity');
    if (idRaw) {
      const id = JSON.parse(idRaw);
      let changed = false;
      if ('ist_kind' in id) { id.is_child = id.ist_kind; delete id.ist_kind; changed = true; }
      if ('verwalter' in id) { id.guardians = id.verwalter; delete id.verwalter; changed = true; }
      if (changed) writeLocal(IDENTITY_STORAGE_KEY, JSON.stringify(id));
    }
  } catch { /* ignore */ }
})();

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
const CHATBG_SWEPT_KEY = localKey("aregoland_legacy_chatbg_swept", {
  stays: "marker",
  why: "Merker, dass die einmalige Räumung alter Chat-Hintergründe auf diesem Gerät gelaufen ist.",
});

(function dropChatBackgroundChoices() {
  try {
    if (readLocal(CHATBG_SWEPT_KEY) === "1") return;
    // Erst sammeln, dann löschen: `localStorage.key(i)` rutscht sonst, weil
    // sich der Index beim Entfernen live verschiebt.
    const stale: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k?.startsWith('aregoland_chatbg_')) stale.push(k);
    }
    for (const k of stale) localStorage.removeItem(k);
    writeLocal(CHATBG_SWEPT_KEY, "1");
  } catch { /* ignore */ }
})();

/**
 * Die Sicherheitsnummern-Bestätigung ist entfallen (Aras-Linie: die Arego-ID IST
 * der Fingerabdruck des Schlüssels, ein Abgleich von Hand legt nichts drauf);
 * safety-number.ts and contact-verification.ts are deleted (4.46).
 * Der Topf `aregoland_contact_verifications` hat weder Schreiber noch Leser mehr;
 * auf Bestandsgeräten liegen dort noch Einträge aus der Zeit mit Oberfläche. Hier
 * einmalig wegräumen, damit sie nicht als Karteileiche in die Sicherung wandern.
 * Idempotent — beim zweiten Lauf ist nichts mehr zu tun.
 */
(function dropContactVerifications() {
  try {
    localStorage.removeItem('aregoland_contact_verifications');
  } catch { /* ignore */ }
})();

/**
 * 1135: Der festverdrahtete „Aregoland Official"-Raum ist raus. Seine
 * Kachel-Reihenfolge (`aregoland_official_tiles`) hat weder Schreiber noch
 * Leser mehr; auf Bestandsgeräten liegt sie noch. Hier einmalig wegräumen,
 * damit sie nicht als Karteileiche liegen bleibt und in die Sicherung wandert.
 * Idempotent — beim zweiten Lauf ist nichts mehr zu tun.
 */
(function dropOfficialTileOrder() {
  try {
    localStorage.removeItem('aregoland_official_tiles');
  } catch { /* ignore */ }
})();

/**
 * 2990: Die Stufen-Bitte des Kindes ist entfallen — der Verwalter setzt nur 0
 * oder 6, ab 12 schaltet das Kind selbst frei. Der Eingang dafür auf dem
 * Verwalter-Gerät (`aregoland_parent_fsk_inbox`) hat weder Schreiber noch Leser
 * mehr; eine dort noch liegende Bitte wird hier einmalig weggeräumt — durch
 * die Speicher-Tür (`dropLocal`), denn ein vom Speicher abgewiesener Wert liegt
 * auf dem Brett, das ein rohes `removeItem` nicht sieht (2912x).
 * Idempotent — beim zweiten Lauf ist nichts mehr zu tun.
 */
(function dropParentFskInbox() {
  dropLocal('aregoland_parent_fsk_inbox');
})();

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
(function dropSelfDeterminedChildLogs() {
  dropLocal('aregoland_child_decision_log');
  dropLocal('aregoland_child_calendar_log');
})();

/**
 * 3404 (Aras 3404f): Ein Kind ist in keinem Haus mehr erkennbar. Die Kind-
 * Markierung des Raum-Managers (`aregoland_child_in_space`, früher
 * `aregoland_kind_in_raum` — mit Kinder- und Verwalter-Namen) und der Merker
 * des `is_child`-Nachtrags (`aregoland_is_child_backfill_done`) haben weder
 * Schreiber noch Leser mehr; sie gehen hier einmalig, durch die Speicher-Tür.
 * Ein gespeichertes `is_child` an Haus-Mitgliedern fällt in `loadSpaces`.
 * Idempotent — beim zweiten Lauf ist nichts mehr zu tun.
 */
(function dropHouseChildMarks() {
  dropLocal('aregoland_child_in_space');
  dropLocal('aregoland_kind_in_raum');
  dropLocal('aregoland_is_child_backfill_done');
})();
