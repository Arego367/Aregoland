/** Lokaler Kontaktspeicher — lokal in localStorage, P2P-synchronisiert via device-sync (1070 Sub b). */

import { getDeviceSync, type DeviceSyncEvent } from "@/app/lib/device-sync";
import { deleteSharedContactProfiles } from "@/app/lib/shared-contact-profiles";
import { deleteContactNote, deleteAllContactNotes } from "@/app/lib/contact-notes";

export interface StoredContact {
  aregolandId: string;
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
}

const CONTACTS_KEY = 'aregoland_contacts';
const NONCES_KEY = 'aregoland_used_nonces';

export function loadContacts(): StoredContact[] {
  try {
    return JSON.parse(localStorage.getItem(CONTACTS_KEY) ?? '[]');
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
  const all = loadContacts();
  const idx = all.findIndex((c) => c.aregolandId === contact.aregolandId);
  if (idx >= 0) {
    // Last-Write-Wins via addedAt (Sync-Konflikte zwischen Geräten auflösen)
    if (Date.parse(all[idx].addedAt) >= Date.parse(contact.addedAt)) return;
    all[idx] = contact;
  } else {
    all.push(contact);
  }
  persistContacts(all);
}

export function isNonceUsed(nonce: string): boolean {
  const used: string[] = JSON.parse(localStorage.getItem(NONCES_KEY) ?? '[]');
  return used.includes(nonce);
}

/** Entfernt einen einzelnen Kontakt */
export function removeContact(aregolandId: string): void {
  internalRemoveContact(aregolandId);
  broadcast({ type: 'contact_remove', aregolandId, ts: nowIso() });
}

function internalRemoveContact(aregolandId: string): void {
  const all = loadContacts();
  const filtered = all.filter((c) => c.aregolandId !== aregolandId);
  if (filtered.length === all.length) return;
  // 63b: eigene lokale Notizen zum Kontakt gehen mit dem Kontakt.
  deleteContactNote(aregolandId);
  persistContacts(filtered);
}

/** Löscht alle Kontakte und Nonces — für vollständigen Account-Reset */
export function deleteContacts(): void {
  localStorage.removeItem(CONTACTS_KEY);
  localStorage.removeItem(NONCES_KEY);
  deleteSharedContactProfiles();
  deleteAllContactNotes();
  notifyContactsChanged();
}

/**
 * Aktualisiert NUR den Anzeigenamen-Schnappschuss eines bestehenden Kontakts
 * (Aufgabe 63a — eingefrorenen Namen entschärfen). Quelle ist der `profile_share`-
 * Kanal bzw. der `senderName`-Fallback aus eingehenden Nachrichten. Kein
 * device-sync-Broadcast: jedes eigene Gerät führt den Namen über seinen eigenen
 * Empfangskanal nach, ein Re-Broadcast würde nur Schleifen erzeugen.
 */
export function updateContactDisplayName(aregolandId: string, displayName: string): boolean {
  if (!aregolandId || !displayName) return false;
  const all = loadContacts();
  const idx = all.findIndex((c) => c.aregolandId === aregolandId);
  if (idx < 0 || all[idx].displayName === displayName) return false;
  all[idx] = { ...all[idx], displayName };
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

export function blockContact(aregolandId: string): void {
  if (internalBlockContact(aregolandId)) {
    broadcast({ type: 'contact_block', aregolandId, ts: nowIso() });
  }
}

function internalBlockContact(aregolandId: string): boolean {
  const list = loadBlocked();
  if (list.includes(aregolandId)) return false;
  list.push(aregolandId);
  persistBlocked(list);
  return true;
}

export function unblockContact(aregolandId: string): void {
  if (internalUnblockContact(aregolandId)) {
    broadcast({ type: 'contact_unblock', aregolandId, ts: nowIso() });
  }
}

function internalUnblockContact(aregolandId: string): boolean {
  const list = loadBlocked();
  if (!list.includes(aregolandId)) return false;
  persistBlocked(list.filter(id => id !== aregolandId));
  return true;
}

export function isBlocked(aregolandId: string): boolean {
  return loadBlocked().includes(aregolandId);
}

export function markNonceUsed(nonce: string): void {
  const used: string[] = JSON.parse(localStorage.getItem(NONCES_KEY) ?? '[]');
  used.push(nonce);
  // Max 200 Nonces lokal speichern
  if (used.length > 200) used.splice(0, used.length - 200);
  localStorage.setItem(NONCES_KEY, JSON.stringify(used));
}

// ── Device-Sync Integration (1070 Sub b) ─────────────────────────────────────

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
        internalRemoveContact(event.aregolandId);
        break;
      case 'contact_block':
        internalBlockContact(event.aregolandId);
        break;
      case 'contact_unblock':
        internalUnblockContact(event.aregolandId);
        break;
      case 'request_snapshot': {
        const snap: DeviceSyncEvent = {
          type: 'snapshot',
          contacts: loadContacts(),
          blocked: loadBlocked(),
          ts: nowIso(),
        };
        sync.broadcast(snap).catch(() => {});
        break;
      }
      case 'snapshot': {
        for (const c of event.contacts) internalSaveContact(c);
        for (const id of event.blocked) internalBlockContact(id);
        break;
      }
    }
  });
}
