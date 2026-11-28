/**
 * The service worker's half of the locked-device call gate (1654/3509p) — a
 * thin adapter, not a rule of its own (5444, ceo 5444c: accepted shell
 * adapter). The rule is the core's (card App part `ringgate`, question
 * `allowed`, `core/src/cards/app/ring_gate.rs`); the service worker has no
 * core loaded, so it reads the mirrored payload (`computeCallContactsPayload`)
 * and looks the room up here. Its guard: the `gate` steps of
 * `native/shared/generated/vectors/ring-gate.json` are written from the core
 * and replayed against these two functions on every `pnpm native:gen` check
 * (`scripts/native-shared/vectors/ring-gate.ts`); the Android shell's
 * `CallGateLogic` replays the same steps (`CallGateLogicCheck`).
 *
 * Pure: no IndexedDB, no `self` — the store and the push handler stay in
 * `sw.ts`.
 */

/** What the service worker keeps of the mirrored payload. */
export interface CallContactsLite {
  /** Strangers may ring (`strangerCallsAllowed`), read as the core reads it: JavaScript truthiness. */
  allowStrangers: boolean;
  /** The allowed call pair rooms of this device (`allowedCallRooms`); only text can match a room. */
  rooms: string[];
  /** 3509p: rooms with the members of my real groups (`groupCallRooms`) — they admit ONLY a group ring. */
  groupRooms?: string[];
}

const texts = (v: unknown): string[] => (Array.isArray(v) ? v.filter((r): r is string => typeof r === "string") : []);

/** The payload as the page sends it (already parsed) → what is stored. */
export function readCallContacts(parsed: unknown): CallContactsLite {
  const p = (parsed && typeof parsed === "object" ? parsed : {}) as Record<string, unknown>;
  return { allowStrangers: Boolean(p.allowStrangers), rooms: texts(p.rooms), groupRooms: texts(p.groupRooms) };
}

/**
 * May a call wake for `room`, after the payload was mirrored once: strangers
 * allowed → yes; no room → no; an allowed room → yes; a group ring also in a
 * group room.
 */
export function callRoomAllowed(stored: CallContactsLite, room: string, groupRing: boolean): boolean {
  if (stored.allowStrangers) return true;
  if (!room) return false;
  if (stored.rooms.includes(room)) return true;
  return groupRing && Array.isArray(stored.groupRooms) && stored.groupRooms.includes(room);
}
