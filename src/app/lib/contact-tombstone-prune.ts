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
 * kein neuer Server-Speicher, keine Registry-Änderung ({@link account-existence}).
 * Ein lebendes (auch nur offline) Gerät liefert 200 und bleibt unangetastet;
 * Netzfehler verwerfen nie, 404 erst beim zweiten Rundgang (2943, siehe
 * {@link NOT_FOUND_SEEN_KEY}).
 *
 * Rhythmus (999b): Der Rundgang läuft NICHT mehr bei jedem App-Start, sondern
 * höchstens alle {@link SWEEP_INTERVAL_MS} — und auch dann nur für Geräte, von
 * denen seit {@link HEARD_RECENTLY_MS} nichts mehr kam. Wer gerade noch verbunden
 * war oder angerufen hat, lebt sichtbar; den fragt niemand nach. Auf Vorrat wird
 * hier nichts geprüft: ein vergessener Kontakt darf liegen bleiben (Aras, 903c).
 * Der Merker, wann zuletzt gelaufen wurde, liegt rein lokal auf dem Gerät.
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
import { removeContactCategoriesLocal } from "@/app/lib/contact-categories";
import { getAllContactRosters, removeContactRoster } from "@/app/lib/contact-device-rosters";
import { clearGuardianTarget } from "@/app/lib/signal/guardian-targets";
import { getVerwalter, removeVerwalter } from "@/app/auth/identity";
import { loadPersistedChats, removePersistedChat, deleteContactStatus, clearChatLocal } from "@/app/lib/chats";
import { loadCallLog, removeCallLogEntriesFor, clearCallsSeenFor } from "@/app/lib/calls";
import { removeSharedContactProfile, isDeletedAccountContact } from "@/app/lib/shared-contact-profiles";
import { deriveRoomId } from "@/app/auth/share";
import { isDeviceId } from "@/app/auth/crypto";
import { fetchAccountStatus } from "@/app/lib/account-existence";
import { getDeviceLastSeen } from "@/app/lib/device-last-seen";
import { readLocal, writeLocal, dropLocal, localKey } from "@/app/lib/local-store";

/** Wann der Rundgang zuletzt gelaufen ist — rein lokal, `localStorage.clear()` räumt mit. */
const LAST_SWEEP_KEY = localKey("aregoland_tombstone_sweep_at", {
  stays: "device",
  why: "Zeitpunkt des letzten Aufräum-Rundgangs dieses Geräts.",
});
/**
 * 2943 (H LOW): the server keeps a tombstone (410) only for 30 days; after that
 * a deleted account answers 404 like one that never existed, and the sweep
 * used to keep its ghost forever. A 404 now counts too — but only on TWO sweeps
 * at least {@link SWEEP_INTERVAL_MS} apart (first 404 remembered here, any 200
 * clears it). One 404 alone may be a missed registration insert on the server
 * (server.js `/whoami/:id`), and a single bad answer must not purge a contact.
 */
const NOT_FOUND_SEEN_KEY = localKey("aregoland_tombstone_404_seen", {
  stays: "device",
  why: "Wann dieses Gerät für eine Kennung zum ersten Mal 404 gesehen hat (Aufräum-Rundgang).",
});

function loadNotFoundSeen(): Record<string, number> {
  try {
    const raw = JSON.parse(readLocal(NOT_FOUND_SEEN_KEY) ?? "{}");
    return raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, number>) : {};
  } catch {
    return {};
  }
}

function saveNotFoundSeen(map: Record<string, number>): void {
  if (Object.keys(map).length === 0) dropLocal(NOT_FOUND_SEEN_KEY);
  else writeLocal(NOT_FOUND_SEEN_KEY, JSON.stringify(map));
}

/** 999b (Aras): „z.B. alle 7 Tage oder so" statt bei jedem Start. */
export const SWEEP_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;
/** 999b (Aras): „und nur wenn nichts gehört von ihm" — sonst gar nicht erst fragen. */
export const HEARD_RECENTLY_MS = 7 * 24 * 60 * 60 * 1000;

let sweptThisSession = false;

function lastSweepAt(): number {
  try {
    const raw = Number(readLocal(LAST_SWEEP_KEY) ?? "");
    return Number.isFinite(raw) && raw > 0 ? raw : 0;
  } catch {
    return 0; // kein Speicher lesbar → wie „noch nie gelaufen"
  }
}

function noteSweepStarted(at: number): void {
  // Bewusst VOR den Server-Fragen: bricht der Lauf ab (App geschlossen, Netz weg),
  // soll der nächste Start nicht sofort wieder losfragen. Was liegen blieb, holt
  // das nächste Fenster — der Rundgang ist ein Hausmeister, kein Notdienst.
  writeLocal(LAST_SWEEP_KEY, String(at));
}

/**
 * Volle lokale Tilgung EINER toten Geräte-ID — gleiche Quellen wie die
 * Kontakt-Entfernung in App.tsx (purgeContactEverywhere), nur ohne Personen-
 * Expansion und ohne Live-Verbindungsabbau (ein totes Gerät hat keine).
 */
function purgeDeadDeviceLocally(selfDeviceId: string, id: string): void {
  removeContact(id, "sweep");
  deleteContactStatus(id);
  removePersistedChat(id);
  removeCallLogEntriesFor(id);
  clearCallsSeenFor(id);
  removeContactRoster(id);
  removeSharedContactProfile(id);
  clearGuardianTarget(id);
  if (selfDeviceId) clearChatLocal(deriveRoomId(selfDeviceId, id));
  // Ohne Re-Broadcast: der Prune läuft auf jedem Gerät selbst — nur der lokale
  // Kategorien-Eintrag wird geräumt, sonst überholte ein Gerät die anderen.
  removeContactCategoriesLocal(id);
}

/**
 * Höchstens alle {@link SWEEP_INTERVAL_MS} (und nie zweimal je Sitzung): alle
 * bekannten Verwalter-/Kontakt-/Roster-/Chat-/Anruf-Geräte, von denen länger
 * nichts kam, gegen den Server-Tombstone prüfen und eindeutig gelöschte restlos
 * verwerfen. Best-effort, nebenläufig zum Start; gibt zurück, ob etwas entfernt
 * wurde (dann Personen-Liste neu bauen — Event `aregoland-contacts-changed`).
 */
export async function pruneTombstonedKnownDevices(selfDeviceId: string): Promise<boolean> {
  if (sweptThisSession) return false;
  // Offline hat der Rundgang nichts zu suchen: jede Frage liefe ins Leere und
  // verbrauchte trotzdem das nächste 7-Tage-Fenster. Dann lieber beim nächsten
  // Start erneut versuchen (Sitzungs-Riegel bewusst NICHT gesetzt).
  try { if (navigator.onLine === false) return false; } catch { /* kein navigator */ }
  const now = Date.now();
  const last = lastSweepAt();
  // Beim allerersten Mal (kein Merker) sofort laufen; sonst erst nach Ablauf des
  // Fensters. Eine in der Zukunft liegende Marke (Gerätezeit zurückgestellt) gilt
  // als abgelaufen, sonst schwiege der Rundgang für immer.
  if (last > 0 && last <= now && now - last < SWEEP_INTERVAL_MS) {
    sweptThisSession = true;
    return false;
  }
  sweptThisSession = true;
  noteSweepStarted(now);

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
  // Eingehende Anrufe sind ein zweiter Beleg „von dem kam was" — beim Durchgehen
  // des Logs gleich mitnehmen, damit dafür nichts ein zweites Mal geladen wird.
  const lastIncomingCall = new Map<string, number>();
  try {
    for (const call of loadCallLog()) {
      if (!call.contactId) continue;
      candidates.add(call.contactId);
      // Ein verpasster Anruf zählt genauso: er kam von DORT, das Konto lebte also.
      if (call.direction === 'outgoing') continue;
      const at = Number(call.timestamp);
      if (Number.isFinite(at) && at > (lastIncomingCall.get(call.contactId) ?? 0)) {
        lastIncomingCall.set(call.contactId, at);
      }
    }
  } catch { /* kein Anruf-Log */ }
  const guardians = new Set<string>();
  try {
    for (const g of getVerwalter()) { candidates.add(g); guardians.add(g); }
  } catch { /* kein Kind-Konto */ }
  if (selfDeviceId) candidates.delete(selfDeviceId);
  if (!candidates.size) return false;

  /**
   * Kam von diesem Gerät zuletzt etwas? Zwei rein lokale Beobachtungen: die
   * hergestellte P2P-Verbindung / empfangene Geräte-Liste (device-last-seen) und
   * ein eingehender Anruf. Beides beweist, dass das Konto lebt — dann bleibt die
   * Frage an den Server aus (999b). Kein Server-Verlauf, nichts Geteiltes.
   */
  const heardRecently = (id: string): boolean => {
    const call = lastIncomingCall.get(id) ?? 0;
    if (call > 0 && call <= now && now - call < HEARD_RECENTLY_MS) return true;
    const seen = getDeviceLastSeen(id);
    if (!seen) return false;
    const t = Date.parse(seen);
    return Number.isFinite(t) && t <= now && now - t < HEARD_RECENTLY_MS;
  };

  let changed = false;
  const notFoundSeen = loadNotFoundSeen();
  let notFoundChanged = false;
  // Forget first-404 notes of ids that are no longer candidates at all.
  for (const id of Object.keys(notFoundSeen)) {
    if (!candidates.has(id)) { delete notFoundSeen[id]; notFoundChanged = true; }
  }
  for (const id of candidates) {
    // Nur echte Geräte-IDs prüfen (keine Mock-/Gruppen-IDs), Konto-Löschungs-
    // Markierte gewollt stehen lassen (74: „Gelöschtes Konto" bleibt sichtbar).
    if (!isDeviceId(id) || isDeletedAccountContact(id)) continue;
    if (heardRecently(id)) continue;
    const status = await fetchAccountStatus(id);
    if (status === 404) {
      // 2943: second 404 at least one sweep window after the first → gone.
      const first = notFoundSeen[id];
      if (!(typeof first === "number" && first <= now && now - first >= SWEEP_INTERVAL_MS)) {
        if (typeof first !== "number" || first > now) { notFoundSeen[id] = now; notFoundChanged = true; }
        continue;
      }
    } else {
      if (status === 200 && id in notFoundSeen) { delete notFoundSeen[id]; notFoundChanged = true; }
      if (status !== 410) continue;
    }
    if (id in notFoundSeen) { delete notFoundSeen[id]; notFoundChanged = true; }

    // Verwalter-Sonderfall: Kind nie ohne Verwalter zurücklassen.
    if (guardians.has(id)) {
      const remaining = getVerwalter().filter((g) => g !== id);
      if (remaining.length === 0) continue; // letzter Verwalter → stehen lassen
      removeVerwalter(id);
    }
    purgeDeadDeviceLocally(selfDeviceId, id);
    changed = true;
  }
  if (notFoundChanged) saveNotFoundSeen(notFoundSeen);
  if (changed) {
    try { window.dispatchEvent(new CustomEvent("aregoland-contacts-changed")); } catch { /* kein window */ }
  }
  return changed;
}

/** Nur für Tests: den Sitzungs-Riegel zurücksetzen (der Zeit-Merker bleibt). */
export function resetTombstoneSweepSession(): void {
  sweptThisSession = false;
}
