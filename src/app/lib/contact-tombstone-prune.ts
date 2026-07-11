/**
 * Gelöschte/getombstonete Verwalter-/Kontakt-Geräte verwerfen statt ewig falten
 * (Support #79 / #64). Fällt ein Gerät aus einem Konto (Reset/Löschung), bleibt es
 * server-seitig bewusst als AL-ID-Geschwister im Familien-Verbund stehen, damit
 * Alt-Clients den Verwalter noch zu EINER Person falten (getAccountLinkedDeviceIds).
 * Ein WIRKLICH gelöschtes Gerät (Tombstone) soll der Client dagegen ganz verwerfen,
 * nicht als toten Zweig ewig mitführen — sonst zeigt das Kind den Verwalter weiter
 * doppelt, bis es das tote Gerät von Hand entfernt. Falten allein reicht nicht:
 * mergePersonBucket wählt als Vertreter die kleinste Geräte-ID, der gefaltete
 * Eintrag kann also ausgerechnet am TOTEN Gerät hängen.
 *
 * Erkennung: Der Server meldet ein gelöschtes/getombstonetes Gerät über
 * `GET /whoami/<id>` mit HTTP 410 (`account_deleted`) — reine Presence-Auflösung,
 * kein neuer Server-Speicher, keine Registry-Änderung. Ein lebendes (auch nur
 * offline) Gerät liefert 200 und bleibt unangetastet; 404/Netzfehler verwerfen nie.
 *
 * Tilgung je totem Gerät = die volle lokale Räumung wie beim Kontakt-Entfernen
 * (buildMenschenEntries speist Einträge aus Kontakten, PersistedChats UND Anruf-Log
 * — ein halber Prune ließe die Geisterkarte über die anderen Quellen weiterleben).
 * Bewusst OHNE Personen-Expansion (getPersonDevices): ist der Falt-Anker schon
 * registriert, würde die Expansion sonst die LEBENDEN Geräte derselben Person
 * mitreißen. Hier stirbt immer nur exakt die tote Geräte-ID.
 *
 * Grenzen: (1) Kind-Schutz — ein toter VERWALTER wird nur verworfen, wenn danach
 * noch mindestens ein Verwalter bleibt; ein Kind wird nie durch ein totes Gerät
 * aus der Verwaltung gelöst. (2) Ein per Konto-Löschung markierter Kontakt
 * (isDeletedAccountContact) bleibt stehen — der zeigt gewollt „Gelöschtes Konto"
 * samt Verlauf und ist kein Geister-Doppel.
 */
import { loadContacts, removeContact } from "@/app/auth/contacts";
import { getAllContactRosters, removeContactRoster } from "@/app/lib/contact-device-rosters";
import { clearGuardianTarget } from "@/app/lib/signal/guardian-targets";
import { getVerwalter, removeVerwalter } from "@/app/auth/identity";
import { loadPersistedChats, removePersistedChat, deleteContactStatus, clearChatLocal } from "@/app/lib/chats";
import { loadCallLog, removeCallLogEntriesFor, clearCallsSeenFor } from "@/app/lib/calls";
import { removeSharedContactProfile, isDeletedAccountContact } from "@/app/lib/shared-contact-profiles";
import { deriveRoomId } from "@/app/auth/share";
import { isDeviceId } from "@/app/auth/crypto";

let sweptThisSession = false;

/**
 * Ist die bekannte Geräte-ID server-seitig getombstonet (gelöscht)? Nur ein
 * eindeutiges HTTP 410 zählt — 200/404/Netzfehler lassen das Gerät in Ruhe.
 */
async function isTombstoned(deviceId: string): Promise<boolean> {
  try {
    const resp = await fetch(`/whoami/${encodeURIComponent(deviceId)}`);
    return resp.status === 410;
  } catch {
    return false;
  }
}

/**
 * Volle lokale Tilgung EINER toten Geräte-ID — gleiche Quellen wie die
 * Kontakt-Entfernung in App.tsx (purgeContactEverywhere), nur ohne Personen-
 * Expansion und ohne Live-Verbindungsabbau (ein totes Gerät hat keine).
 */
function purgeDeadDeviceLocally(selfDeviceId: string, id: string): void {
  removeContact(id);
  deleteContactStatus(id);
  removePersistedChat(id);
  removeCallLogEntriesFor(id);
  clearCallsSeenFor(id);
  removeContactRoster(id);
  removeSharedContactProfile(id);
  clearGuardianTarget(id);
  if (selfDeviceId) clearChatLocal(deriveRoomId(selfDeviceId, id));
  try {
    const cats = JSON.parse(localStorage.getItem("aregoland_contact_categories") ?? "{}");
    if (id in cats) {
      delete cats[id];
      localStorage.setItem("aregoland_contact_categories", JSON.stringify(cats));
    }
  } catch { /* localStorage-Parse-Fehler ignorieren */ }
}

/**
 * Einmal je Sitzung: alle bekannten Verwalter-/Kontakt-/Roster-/Chat-/Anruf-Geräte
 * gegen den Server-Tombstone prüfen und eindeutig gelöschte restlos verwerfen.
 * Best-effort, nebenläufig zum Start; gibt zurück, ob etwas entfernt wurde
 * (dann Personen-Liste neu bauen — Event `aregoland-contacts-changed`).
 */
export async function pruneTombstonedKnownDevices(selfDeviceId: string): Promise<boolean> {
  if (sweptThisSession) return false;
  sweptThisSession = true;

  const candidates = new Set<string>();
  try {
    for (const c of loadContacts()) if (c.deviceId) candidates.add(c.deviceId);
  } catch { /* kein Kontakt-Store */ }
  try {
    for (const r of getAllContactRosters()) for (const d of r.devices) if (d?.deviceId) candidates.add(d.deviceId);
  } catch { /* kein Roster-Store */ }
  try {
    for (const chat of loadPersistedChats()) if (!chat.isGroup && chat.id) candidates.add(chat.id);
  } catch { /* kein Chat-Store */ }
  try {
    for (const call of loadCallLog()) if (call.contactId) candidates.add(call.contactId);
  } catch { /* kein Anruf-Log */ }
  const guardians = new Set<string>();
  try {
    for (const g of getVerwalter()) { candidates.add(g); guardians.add(g); }
  } catch { /* kein Kind-Konto */ }
  if (selfDeviceId) candidates.delete(selfDeviceId);
  if (!candidates.size) return false;

  let changed = false;
  for (const id of candidates) {
    // Nur echte Geräte-IDs prüfen (keine Mock-/Gruppen-IDs), Konto-Löschungs-
    // Markierte gewollt stehen lassen (74: „Gelöschtes Konto" bleibt sichtbar).
    if (!isDeviceId(id) || isDeletedAccountContact(id)) continue;
    if (!(await isTombstoned(id))) continue;

    // Verwalter-Sonderfall: Kind nie ohne Verwalter zurücklassen.
    if (guardians.has(id)) {
      const remaining = getVerwalter().filter((g) => g !== id);
      if (remaining.length === 0) continue; // letzter Verwalter → stehen lassen
      removeVerwalter(id);
    }
    purgeDeadDeviceLocally(selfDeviceId, id);
    changed = true;
  }
  if (changed) {
    try { window.dispatchEvent(new CustomEvent("aregoland-contacts-changed")); } catch { /* kein window */ }
  }
  return changed;
}
