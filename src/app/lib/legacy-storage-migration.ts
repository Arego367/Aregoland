/**
 * Migration (Aufgabe 1066): localStorage-Keys/Properties mit deutschen Bestandteilen
 * einmalig auf englische Pendants umschreiben. Liest alte Keys, schreibt neue, löscht alte.
 *
 * Wird beim Import als Side-Effect ausgeführt. Idempotent — bei zweitem Lauf
 * existieren die alten Keys nicht mehr.
 */

import { writeLocal, movedLocalKey, dropLocal } from "@/app/lib/local-store";
import { IDENTITY_STORAGE_KEY } from "@/app/auth/identity";
(function migrateLegacyStorageKeys() {
  try {
    const renameKey = (oldKey: string, newKey: string) => {
      const v = localStorage.getItem(oldKey);
      if (v === null) return;
      // 2117: the old key goes only once the value REALLY lies under the new
      // one — otherwise it stays, and the next start tries again.
      if (localStorage.getItem(newKey) === null && !writeLocal(movedLocalKey(newKey), v)) return;
      localStorage.removeItem(oldKey);
    };
    renameKey('aregoland_kind_in_raum', 'aregoland_child_in_space');
    renameKey('aregoland_verwalter_approved', 'aregoland_guardian_approved');
    const idRaw = localStorage.getItem('aregoland_identity');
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
(function dropChatBackgroundChoices() {
  try {
    // Erst sammeln, dann löschen: `localStorage.key(i)` rutscht sonst, weil
    // sich der Index beim Entfernen live verschiebt.
    const stale: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k?.startsWith('aregoland_chatbg_')) stale.push(k);
    }
    for (const k of stale) localStorage.removeItem(k);
  } catch { /* ignore */ }
})();

/**
 * Die Sicherheitsnummern-Bestätigung ist entfallen (Aras-Linie: die Arego-ID IST
 * der Fingerabdruck des Schlüssels, ein Abgleich von Hand legt nichts drauf).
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
