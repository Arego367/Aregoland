/** Lokaler Kontaktspeicher — lokal in localStorage, P2P-synchronisiert via device-sync (1070 Sub b). */

import { getDeviceSync, type DeviceSyncEvent } from "@/app/lib/device-sync";
import { loadIdentity } from "@/app/auth/identity";
import { getAccountRoster } from "@/app/lib/account-devices";
import { deleteSharedContactProfiles } from "@/app/lib/shared-contact-profiles";
import { removeContactRoster, deleteContactDeviceRosters } from "@/app/lib/contact-device-rosters";
import { clearGuardianTarget, clearGuardianTargets } from "@/app/lib/signal/guardian-targets";
import { deleteContactNote, deleteAllContactNotes } from "@/app/lib/contact-notes";
import { clearContactVerification, deleteAllContactVerifications } from "@/app/lib/contact-verification";
import { registerContactBan, revokeContactBan } from "@/app/lib/contact-bans";
import { removeCallGrantsForContact, notifyContactRevoked } from "@/app/lib/call-permits";
import {
  markTombstone,
  clearTombstone,
  tombstonedAt,
  isResurrection,
  exportTombstones,
  mergeTombstones,
} from "@/app/lib/device-sync-tombstones";

// Lösch-Notiz-Töpfe (Aufgabe 370): gelöschte Kontakte bzw. aufgehobene Blocks.
const POT_CONTACT = "contact";
const POT_BLOCKED = "blocked";

export interface StoredContact {
  deviceId: string;
  displayName: string;
  publicKeyJwk: JsonWebKey;
  addedAt: string;
  /**
   * Aufgabe 359: öffentliche AL-ID des Kontakts (Format „AL-…"), falls beim
   * Hinzufügen bekannt (aus dem Share-Payload / Verzeichnis). Anzeige fällt auf
   * den Fingerabdruck zurück, wenn nicht gesetzt. Rein additiv — Bestands-
   * kontakte ohne Feld bleiben gültig.
   */
  alId?: string;
  /**
   * Aufgabe 635 (Schicht 2): öffentlicher KONTO-Schlüssel des Kontakts (ECDSA-P-256
   * JWK), Trust-on-first-use beim Erst-Koppeln (authentisch im Koppel-Payload). Er
   * ist der STABILE Identitäts-Anker der Person: ab dann prüft jede vom Kontakt
   * geteilte Geräte-Liste ihre Signatur gegen diesen Schlüssel und aktualisiert die
   * Geräte lokal — der Kontakt friert nie wieder auf eine tote Geräte-ID ein.
   * Optional — Bestandskontakte ohne Feld bleiben gültig (TOFU lernt ihn beim
   * nächsten signierten Geräte-Listen-Empfang nach).
   */
  accountKeyJwk?: JsonWebKey;
}

const CONTACTS_KEY = 'aregoland_contacts';
const NONCES_KEY = 'aregoland_used_nonces';

export function loadContacts(): StoredContact[] {
  try {
    const all: StoredContact[] = JSON.parse(localStorage.getItem(CONTACTS_KEY) ?? '[]');
    // 428 (Forgejo #21): Bestands-Selbsteinträge defensiv ausblenden — so
    // verschwindet ein bereits gespeicherter eigener Kontakt sofort, ohne
    // Migration. Neuanlage verhindert der Guard in internalSaveContact.
    const myDeviceId = loadIdentity()?.deviceId;
    return myDeviceId ? all.filter((c) => c.deviceId !== myDeviceId) : all;
  } catch {
    return [];
  }
}

function persistContacts(list: StoredContact[]): void {
  localStorage.setItem(CONTACTS_KEY, JSON.stringify(list));
  notifyContactsChanged();
}

function notifyContactsChanged(): void {
  window.dispatchEvent(new CustomEvent('aregoland-contacts-changed'));
}

function broadcast(event: DeviceSyncEvent): void {
  getDeviceSync().broadcast(event).catch(() => {});
}

function nowIso(): string { return new Date().toISOString(); }

export function saveContact(contact: StoredContact): void {
  internalSaveContact(contact);
  broadcast({ type: 'contact_add', contact, ts: nowIso() });
}

function internalSaveContact(contact: StoredContact): void {
  // 428 (Forgejo #21): Niemals sich selbst als Kontakt speichern. Zentraler
  // Guard für alle Pfade (QR/Kurzcode-Scan des eigenen Codes, reflektiertes
  // Sym-Pairing, Anfrage von sich selbst, Device-Sync-Echo). Eine eigene ID
  // als Kontakt ist immer ein Fehler.
  const myDeviceId = loadIdentity()?.deviceId;
  if (myDeviceId && contact.deviceId === myDeviceId) return;
  // 539a: Auch ein SCHWESTERGERÄT des eigenen Kontos (gleicher EUDI-Hash, andere
  // deviceId) ist kein Kontakt — die eigenen Geräte gleichen sich still über
  // device-sync ab und teilen ihre `device_roster` untereinander NICHT als
  // Kontakt-Verkehr. Ohne diesen Guard landet ein eigenes Zweitgerät als
  // „Kontakt" in der Menschen-Liste (eigenes Konto erscheint doppelt) und sein
  // Geräte-Abgleich-Paket kann als roher Chat-Text durchschlagen.
  if (getAccountRoster().some((d) => d.deviceId === contact.deviceId)) return;

  const tsMs = Date.parse(contact.addedAt) || 0;
  // 370: Lösch-Notiz verdeckt einen älteren/gleichalten Eintrag → keine Wiederbelebung.
  if (isResurrection(POT_CONTACT, contact.deviceId, tsMs)) {
    internalRemoveContact(contact.deviceId, tombstonedAt(POT_CONTACT, contact.deviceId), false);
    return;
  }
  const all = loadContacts();
  const idx = all.findIndex((c) => c.deviceId === contact.deviceId);
  if (idx >= 0) {
    // Last-Write-Wins via addedAt (Sync-Konflikte zwischen Geräten auflösen)
    if (Date.parse(all[idx].addedAt) >= Date.parse(contact.addedAt)) return;
    // 635 (Schicht 2): Konto-Schlüssel per Trust-on-first-use halten — ein einmal
    // gebundener Anker wird durch ein neueres Update NICHT überschrieben oder
    // verworfen; ein abweichender neuer Schlüssel zählt nicht (Schutz vor
    // Unterschieben). Nur wenn noch keiner gebunden war, übernimmt der neue.
    const keptAccountKey = all[idx].accountKeyJwk ?? contact.accountKeyJwk;
    all[idx] = keptAccountKey ? { ...contact, accountKeyJwk: keptAccountKey } : contact;
  } else {
    all.push(contact);
  }
  // Legitimes (jüngeres) Wieder-Anlegen überholt die alte Lösch-Notiz.
  clearTombstone(POT_CONTACT, contact.deviceId);
  persistContacts(all);
}

export function isNonceUsed(nonce: string): boolean {
  const used: string[] = JSON.parse(localStorage.getItem(NONCES_KEY) ?? '[]');
  return used.includes(nonce);
}

/** Entfernt einen einzelnen Kontakt */
export function removeContact(deviceId: string): void {
  internalRemoveContact(deviceId);
  broadcast({ type: 'contact_remove', deviceId, ts: nowIso() });
}

function internalRemoveContact(deviceId: string, deletedAtMs = Date.now(), tombstone = true): void {
  // 370: Lösch-Notiz auch setzen, wenn der Kontakt lokal gar nicht (mehr) liegt —
  // so blockt sie eine spätere Wiederbelebung aus dem Schnappschuss eines Dritt-Geräts.
  if (tombstone) markTombstone(POT_CONTACT, deviceId, deletedAtMs);
  // 454i: Die Anruf-Freigaben dieses Kontakts gehen mit dem Kontakt — auf dem
  // Verwalter-Gerät wird danach kein Erlaubnis-Schein mehr erneuert. Läuft vor
  // dem Früh-Return, damit es auch greift, wenn der Kontakt-Schnappschuss hier
  // schon weg ist (z.B. device-sync-Reihenfolge).
  // 454cx (Hold-und-Pull): Der Widerruf wird auf dem Verwalter-Gerät gehalten und
  // dem Kind beim Online-Gehen zugestellt (kein Server-Speicher). Kind entfernt den
  // Kontakt, Anrufer löscht den Schein; der Schein läuft als Backstop ≤14 Tage aus.
  const removedGrants = removeCallGrantsForContact(deviceId);
  if (removedGrants.length) {
    void notifyContactRevoked(removedGrants);
  }
  const all = loadContacts();
  const filtered = all.filter((c) => c.deviceId !== deviceId);
  if (filtered.length === all.length) return;
  // 63b: eigene lokale Notizen zum Kontakt gehen mit dem Kontakt.
  deleteContactNote(deviceId);
  // 506: die vom Kontakt geteilte Geräte-Liste geht mit dem Kontakt.
  removeContactRoster(deviceId);
  // 635 (Schicht 1): flüchtige Verwalter-Geräte-Auflösung dieses Kontakts vergessen.
  clearGuardianTarget(deviceId);
  // 382: der lokale Verifikations-Status (Sicherheitsnummer) gilt nur für diesen
  // Schlüssel — mit dem Kontakt entfernen, sonst würde ein gleichnamiger neuer
  // Kontakt fälschlich als „geprüft" erscheinen.
  clearContactVerification(deviceId);
  persistContacts(filtered);
}

/** Löscht alle Kontakte und Nonces — für vollständigen Account-Reset */
export function deleteContacts(): void {
  localStorage.removeItem(CONTACTS_KEY);
  localStorage.removeItem(NONCES_KEY);
  deleteSharedContactProfiles();
  deleteContactDeviceRosters();
  deleteAllContactNotes();
  deleteAllContactVerifications(); // 382: lokale Sicherheitsnummern-Bestätigungen
  clearGuardianTargets(); // 635 (Schicht 1): flüchtige Verwalter-Geräte-Auflösung
  notifyContactsChanged();
}

/**
 * Aktualisiert NUR den Anzeigenamen-Schnappschuss eines bestehenden Kontakts
 * (Aufgabe 63a — eingefrorenen Namen entschärfen). Quelle ist der `profile_share`-
 * Kanal bzw. der `senderName`-Fallback aus eingehenden Nachrichten. Kein
 * device-sync-Broadcast: jedes eigene Gerät führt den Namen über seinen eigenen
 * Empfangskanal nach, ein Re-Broadcast würde nur Schleifen erzeugen.
 */
export function updateContactDisplayName(deviceId: string, displayName: string): boolean {
  if (!deviceId || !displayName) return false;
  const all = loadContacts();
  const idx = all.findIndex((c) => c.deviceId === deviceId);
  if (idx < 0 || all[idx].displayName === displayName) return false;
  all[idx] = { ...all[idx], displayName };
  persistContacts(all);
  return true;
}

/**
 * Aufgabe 442 (Forgejo #24): Trägt die öffentliche AL-ID eines bestehenden
 * Kontakts nach. Bestandskontakte vor 359 haben keine AL-ID gespeichert — ohne
 * sie zeigte das Kontakt-Profil die interne Geräte-ID als „Name". Quelle ist
 * `GET /whoami/:deviceId` (Feld `al_id`). Kein device-sync-Broadcast: jedes
 * eigene Gerät füllt seinen Kontakt-Schnappschuss über denselben /whoami-Weg.
 */
export function updateContactAlId(deviceId: string, alId: string): boolean {
  if (!deviceId || !alId) return false;
  const all = loadContacts();
  const idx = all.findIndex((c) => c.deviceId === deviceId);
  if (idx < 0 || all[idx].alId === alId) return false;
  all[idx] = { ...all[idx], alId };
  persistContacts(all);
  return true;
}

/**
 * Aufgabe 635 (Schicht 2): Bindet einen Kontakt per Trust-on-first-use an seinen
 * öffentlichen KONTO-Schlüssel. Speichert ihn NUR, wenn noch keiner gebunden ist
 * (erster Kontakt = Vertrauensanker). Ist schon einer gebunden, bleibt er
 * unverändert — ein ABWEICHENDER Schlüssel wird NICHT übernommen (Schutz vor
 * Unterschieben). Gibt `true` zurück, wenn neu gebunden wurde. Kein device-sync-
 * Broadcast: jedes eigene Gerät lernt den Konto-Schlüssel über seinen eigenen
 * Koppel-/Geräte-Listen-Empfang.
 */
export function bindContactAccountKey(deviceId: string, accountKeyJwk: JsonWebKey): boolean {
  if (!deviceId || !accountKeyJwk) return false;
  const all = loadContacts();
  const idx = all.findIndex((c) => c.deviceId === deviceId);
  if (idx < 0 || all[idx].accountKeyJwk) return false; // unbekannt oder schon gebunden (TOFU)
  all[idx] = { ...all[idx], accountKeyJwk };
  persistContacts(all);
  return true;
}

// ── Blocklist ──

const BLOCKED_KEY = 'aregoland_blocked';

export function loadBlocked(): string[] {
  try { return JSON.parse(localStorage.getItem(BLOCKED_KEY) ?? '[]'); }
  catch { return []; }
}

function persistBlocked(list: string[]): void {
  localStorage.setItem(BLOCKED_KEY, JSON.stringify(list));
  notifyContactsChanged();
}

export function blockContact(deviceId: string): void {
  if (internalBlockContact(deviceId, Date.now())) {
    broadcast({ type: 'contact_block', deviceId, ts: nowIso() });
  }
  // 418b: Block server-seitig auf EUDI-Hash spiegeln, damit auch ein neues/
  // abgespaltenes Profil derselben Person nicht mehr durchkommt. Best-effort im
  // Hintergrund — der lokale Block greift sofort, unabhängig vom Netz.
  void registerContactBan(deviceId);
}

/**
 * Setzt einen Block. `blockTsMs` = Zeitpunkt der Block-Aktion (lokal oder aus dem
 * Event-`ts`); fehlt er (Schnappschuss-Merge ohne Pro-Eintrag-Stempel), gilt der
 * Block nur, wenn KEINE Aufheb-Notiz vorliegt — so wird ein aufgehobener Block
 * nicht aus dem Stand eines Gegen-Geräts wiederbelebt (370).
 */
function internalBlockContact(deviceId: string, blockTsMs?: number): boolean {
  const tomb = tombstonedAt(POT_BLOCKED, deviceId);
  if (tomb > 0) {
    if (blockTsMs !== undefined && blockTsMs >= tomb) {
      clearTombstone(POT_BLOCKED, deviceId); // frischer Block überholt die Aufhebung
    } else {
      return false; // Aufhebung gewinnt → nicht erneut blocken
    }
  }
  const list = loadBlocked();
  if (list.includes(deviceId)) return false;
  list.push(deviceId);
  persistBlocked(list);
  // 454i: Blockieren nimmt auch die Anruf-Freigabe(n) dieses Kontakts mit — ein
  // blockierter Kontakt soll ein Kind nicht weiter anrufen/wecken dürfen.
  // 454cx (Hold-und-Pull): Widerruf wird gehalten und dem Kind beim Online-Gehen
  // zugestellt (kein Server-Speicher); Schein läuft als Backstop ≤14 Tage aus.
  const blockedGrants = removeCallGrantsForContact(deviceId);
  if (blockedGrants.length) {
    void notifyContactRevoked(blockedGrants);
  }
  return true;
}

export function unblockContact(deviceId: string): void {
  markTombstone(POT_BLOCKED, deviceId, Date.now());
  internalUnblockContact(deviceId);
  broadcast({ type: 'contact_unblock', deviceId, ts: nowIso() });
  // 418b: server-seitigen EUDI-Block ebenfalls aufheben (best-effort).
  void revokeContactBan(deviceId);
}

function internalUnblockContact(deviceId: string): boolean {
  const list = loadBlocked();
  if (!list.includes(deviceId)) return false;
  persistBlocked(list.filter(id => id !== deviceId));
  return true;
}

export function isBlocked(deviceId: string): boolean {
  return loadBlocked().includes(deviceId);
}

export function markNonceUsed(nonce: string): void {
  const used: string[] = JSON.parse(localStorage.getItem(NONCES_KEY) ?? '[]');
  used.push(nonce);
  // Max 200 Nonces lokal speichern
  if (used.length > 200) used.splice(0, used.length - 200);
  localStorage.setItem(NONCES_KEY, JSON.stringify(used));
}

// ── Device-Sync Integration (1070 Sub b) ─────────────────────────────────────

/**
 * 370: Nach einem Schnappschuss-Merge lokale Einträge entfernen, die eine (jetzt
 * bekannte) Lösch-Notiz verdeckt — der additive Merge selbst löscht ja nichts.
 */
function pruneTombstonedContacts(): void {
  const all = loadContacts();
  const keep = all.filter((c) => !isResurrection(POT_CONTACT, c.deviceId, Date.parse(c.addedAt) || 0));
  if (keep.length !== all.length) {
    for (const c of all) {
      if (!keep.includes(c)) deleteContactNote(c.deviceId);
    }
    persistContacts(keep);
  }
  const blocked = loadBlocked();
  const keepBlocked = blocked.filter((id) => tombstonedAt(POT_BLOCKED, id) === 0);
  if (keepBlocked.length !== blocked.length) persistBlocked(keepBlocked);
}

let contactSyncWired = false;

/**
 * Registriert Listener am device-sync-Manager. Idempotent — App.tsx ruft das
 * einmal nach startDeviceSync() auf. Empfangs-Events landen in den internal*-
 * Funktionen (kein Re-Broadcast, sonst Loop) und triggern die UI-Änderung
 * über das `aregoland-contacts-changed`-Event.
 */
export function initContactSync(): void {
  if (contactSyncWired) return;
  contactSyncWired = true;
  const sync = getDeviceSync();
  sync.onEvent((event) => {
    switch (event.type) {
      case 'contact_add':
        internalSaveContact(event.contact);
        break;
      case 'contact_remove':
        internalRemoveContact(event.deviceId, Date.parse(event.ts) || Date.now());
        break;
      case 'contact_block':
        internalBlockContact(event.deviceId, Date.parse(event.ts) || Date.now());
        break;
      case 'contact_unblock':
        markTombstone(POT_BLOCKED, event.deviceId, Date.parse(event.ts) || Date.now());
        internalUnblockContact(event.deviceId);
        break;
      case 'request_snapshot': {
        const snap: DeviceSyncEvent = {
          type: 'snapshot',
          contacts: loadContacts(),
          blocked: loadBlocked(),
          tombstones: exportTombstones([POT_CONTACT, POT_BLOCKED]),
          ts: nowIso(),
        };
        sync.broadcast(snap).catch(() => {});
        break;
      }
      case 'snapshot': {
        mergeTombstones(event.tombstones);
        for (const c of event.contacts) internalSaveContact(c);
        for (const id of event.blocked) internalBlockContact(id); // ohne ts → Aufheb-Notiz gewinnt
        pruneTombstonedContacts();
        break;
      }
    }
  });
}
