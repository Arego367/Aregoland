/** Lokaler Kontaktspeicher — nur localStorage, kein Server */

export interface StoredContact {
  aregolandId: string;
  displayName: string;
  publicKeyJwk: JsonWebKey;
  addedAt: string;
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

export function saveContact(contact: StoredContact): void {
  const all = loadContacts();
  const idx = all.findIndex((c) => c.aregolandId === contact.aregolandId);
  if (idx >= 0) all[idx] = contact;
  else all.push(contact);
  localStorage.setItem(CONTACTS_KEY, JSON.stringify(all));
}

export function isNonceUsed(nonce: string): boolean {
  const used: string[] = JSON.parse(localStorage.getItem(NONCES_KEY) ?? '[]');
  return used.includes(nonce);
}

/** Entfernt einen einzelnen Kontakt */
export function removeContact(aregolandId: string): void {
  const all = loadContacts();
  const filtered = all.filter((c) => c.aregolandId !== aregolandId);
  localStorage.setItem(CONTACTS_KEY, JSON.stringify(filtered));
}

/** Löscht alle Kontakte und Nonces — für vollständigen Account-Reset */
export function deleteContacts(): void {
  localStorage.removeItem(CONTACTS_KEY);
  localStorage.removeItem(NONCES_KEY);
}

// ── Blocklist ──

const BLOCKED_KEY = 'aregoland_blocked';

export function loadBlocked(): string[] {
  try { return JSON.parse(localStorage.getItem(BLOCKED_KEY) ?? '[]'); }
  catch { return []; }
}

export function blockContact(aregolandId: string): void {
  const list = loadBlocked();
  if (!list.includes(aregolandId)) list.push(aregolandId);
  localStorage.setItem(BLOCKED_KEY, JSON.stringify(list));
}

export function unblockContact(aregolandId: string): void {
  const list = loadBlocked().filter(id => id !== aregolandId);
  localStorage.setItem(BLOCKED_KEY, JSON.stringify(list));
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
