/**
 * Aregoland — who „An wen senden?" offers (cover sheet 4317): the person's
 * chats (people and groups, the most recent first) and then the contacts that
 * have no chat yet (by name). Pure over its two inputs so the order is
 * testable; the App feeds it `loadPersistedChats()` and `loadContacts()`.
 */

export interface SendTargetChat {
  id: string;
  name: string;
  avatarUrl: string;
  isGroup: boolean;
  roomId: string;
  sortKey: number;
  identityId?: string;
  peerId?: string;
}

export interface SendTargetContact {
  deviceId: string;
  displayName: string;
}

export type SendTarget =
  | { kind: 'chat'; key: string; name: string; isGroup: boolean; avatarUrl: string; chat: SendTargetChat }
  | { kind: 'contact'; key: string; name: string; isGroup: false; avatarUrl: string; contact: SendTargetContact };

export function buildSendTargets(chats: SendTargetChat[], contacts: SendTargetContact[]): SendTarget[] {
  const out: SendTarget[] = [];
  const seen = new Set<string>();
  const sorted = [...chats].sort((a, b) => (b.sortKey || 0) - (a.sortKey || 0));
  for (const c of sorted) {
    if (!c.id || seen.has(c.id)) continue;
    seen.add(c.id);
    // A conversation under a further own identity names its peer in peerId.
    if (c.peerId) seen.add(c.peerId);
    out.push({ kind: 'chat', key: `chat:${c.id}`, name: c.name || c.id, isGroup: c.isGroup, avatarUrl: c.avatarUrl || '', chat: c });
  }
  const rest = contacts
    .filter((c) => c.deviceId && !seen.has(c.deviceId))
    .sort((a, b) => (a.displayName || '').localeCompare(b.displayName || '', 'de'));
  for (const c of rest) {
    seen.add(c.deviceId);
    out.push({ kind: 'contact', key: `contact:${c.deviceId}`, name: c.displayName || c.deviceId, isGroup: false, avatarUrl: '', contact: c });
  }
  return out;
}

/** Narrow the list by a typed name (case-insensitive, anywhere in the name). */
export function filterSendTargets(targets: SendTarget[], query: string): SendTarget[] {
  const q = query.trim().toLocaleLowerCase('de');
  if (!q) return targets;
  return targets.filter((t) => t.name.toLocaleLowerCase('de').includes(q));
}

/** The chat a target's files are handed to — the id the App's `openChat` uses for it. */
export function chatIdOfTarget(target: SendTarget): string {
  return target.kind === 'chat' ? target.chat.id : target.contact.deviceId;
}
