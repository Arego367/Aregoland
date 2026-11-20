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
 * denen seit sieben Tagen (`sweepTables().heardRecentlyMs`) nichts mehr kam. Wer gerade noch verbunden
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
 *
 * 3882a: the marks and the decisions run in the core (card 4,
 * `core/src/cards/people/sweep.rs`: the window, heard-recently, the second
 * 404). This file is the adapter: the session latch, the online check, the
 * candidates from the other cards' stores, the network, the guardian rule and
 * the purge across the stores stay here.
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
import { localKey } from "@/app/lib/local-store";
import { peopleAct, peopleAsk } from "@/app/lib/core/people-core";
import { runPurgePlan } from "@/app/lib/person-purge";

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

// Declared here for the door list (card 0.78); the core names the keys itself.
void LAST_SWEEP_KEY;
void NOT_FOUND_SEEN_KEY;

/**
 * 999b (Aras): „z.B. alle 7 Tage oder so" statt bei jedem Start, „und nur wenn
 * nichts gehört von ihm" — both windows are the core's (`sweep.rs`); 4458af:
 * read from there, never held twice.
 */
export function sweepTables(): { sweepIntervalMs: number; heardRecentlyMs: number } {
  const t = peopleAsk<{ sweepIntervalMs: number; heardRecentlyMs: number }>("small", { q: "tables" });
  return { sweepIntervalMs: t.sweepIntervalMs, heardRecentlyMs: t.heardRecentlyMs };
}

let sweptThisSession = false;

/**
 * Volle lokale Tilgung EINER toten Geräte-ID — 4458ad: the one purge scope of
 * the core (`runPurgePlan`, mode `sweep`): the contact, everything of the
 * device on this device, the categories only here (each device sweeps itself;
 * a re-broadcast would overtake the others).
 */
function purgeDeadDeviceLocally(selfDeviceId: string, id: string): void {
  runPurgePlan("sweep", new Set([id]), selfDeviceId || null);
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
  sweptThisSession = true;
  // Beim allerersten Mal (kein Merker) sofort laufen; sonst erst nach Ablauf des
  // Fensters. Eine in der Zukunft liegende Marke (Gerätezeit zurückgestellt) gilt
  // als abgelaufen, sonst schwiege der Rundgang für immer. Die Marke steht VOR den
  // Server-Fragen: bricht der Lauf ab, fragt der nächste Start nicht sofort wieder
  // — der Rundgang ist ein Hausmeister, kein Notdienst (the core's rule).
  if (!peopleAct<boolean>("sweep", { op: "begin", now })) return false;

  // 4458ad: which devices are candidates (contacts, rosters' devices, 1:1
  // chats, the call log, my guardians — never myself) and each one's last
  // incoming call (a missed one counts: it came from THERE) are the core's
  // (`purge`, `candidates`); here the stores of the other cards are read.
  const read = <T,>(f: () => T, empty: T): T => { try { return f(); } catch { return empty; } };
  const gathered = peopleAsk<{ candidates: string[]; lastIncoming: Record<string, number>; guardians: string[] }>("purge", {
    q: "candidates",
    contacts: read(() => loadContacts().map((c) => ({ deviceId: c.deviceId })), []),
    rosters: read(() => getAllContactRosters().map((r) => ({ devices: r.devices.map((d) => ({ deviceId: d?.deviceId })) })), []),
    chats: read(() => loadPersistedChats().map((c) => ({ id: c.id, isGroup: !!c.isGroup })), []),
    calls: read(() => loadCallLog().map((c) => ({ contactId: c.contactId, direction: c.direction, timestamp: c.timestamp })), []),
    guardians: read(() => getVerwalter(), []),
    me: selfDeviceId || null,
  });
  const candidates = new Set(gathered.candidates);
  const lastIncomingCall = new Map(Object.entries(gathered.lastIncoming));
  const guardians = new Set(gathered.guardians);
  if (!candidates.size) return false;

  /**
   * Kam von diesem Gerät zuletzt etwas? Zwei rein lokale Beobachtungen: die
   * hergestellte P2P-Verbindung / empfangene Geräte-Liste (device-last-seen) und
   * ein eingehender Anruf. Beides beweist, dass das Konto lebt — dann bleibt die
   * Frage an den Server aus (999b). Kein Server-Verlauf, nichts Geteiltes.
   */
  const heardRecently = (id: string): boolean =>
    peopleAsk<boolean>("sweep", { q: "heard", call: lastIncomingCall.get(id) ?? 0, seen: getDeviceLastSeen(id), now });

  let changed = false;
  // Forget first-404 notes of ids that are no longer candidates at all.
  peopleAct("sweep", { op: "forget", candidates: [...candidates] });
  for (const id of candidates) {
    // Nur echte Geräte-IDs prüfen (keine Mock-/Gruppen-IDs), Konto-Löschungs-
    // Markierte gewollt stehen lassen (74: „Gelöschtes Konto" bleibt sichtbar).
    if (!isDeviceId(id) || isDeletedAccountContact(id)) continue;
    if (heardRecently(id)) continue;
    const status = await fetchAccountStatus(id);
    // 410 = gone; 2943: a 404 only on the second sweep a window after the
    // first (one bad answer must not purge); a 200 clears the first-404 note.
    if (!peopleAct<boolean>("sweep", { op: "verdict", id, status, now })) continue;

    // Verwalter-Sonderfall: Kind nie ohne Verwalter zurücklassen (the core's `guardian`).
    const g = peopleAsk<"go" | "skip" | "remove">("purge", {
      q: "guardian", guardian: guardians.has(id), remaining: guardians.has(id) ? getVerwalter().filter((x) => x !== id).length : 0,
    });
    if (g === "skip") continue;
    if (g === "remove") removeVerwalter(id);
    purgeDeadDeviceLocally(selfDeviceId, id);
    changed = true;
  }
  if (changed) {
    try { window.dispatchEvent(new CustomEvent("aregoland-contacts-changed")); } catch { /* kein window */ }
  }
  return changed;
}

/** Nur für Tests: den Sitzungs-Riegel zurücksetzen (der Zeit-Merker bleibt). */
export function resetTombstoneSweepSession(): void {
  sweptThisSession = false;
}
