/**
 * Aregoland — Persönlicher Kontakt-Block auf EUDI-Hash (Aufgabe 418b)
 *
 * Spiegelbild zum Haus-Bann (space-bans.ts), nur ohne Space: blockt ein Nutzer
 * eine Person, hebt dieser Helfer den Block server-seitig auf EUDI-Hash-Ebene —
 * der Server löst den Hash der Ziel-ID auf und speichert ihn, damit ein NEUES
 * oder abgespaltenes Profil derselben Person ebenfalls nicht mehr durchkommt
 * (Kontakt-Anfrage). Der client-seitige Geräte-Block (localStorage
 * `aregoland_blocked` in auth/contacts.ts) bleibt additiv für die lokale
 * Filterung bestehender Kontakte bestehen; dieser Pfad schließt allein das
 * „neues Profil schreibt mich an"-Loch.
 *
 * Privacy-Asymmetrie wie beim Haus: Der Blockierende erfährt den EUDI-Hash der
 * anderen Person NIE — er blockt „dieses Profil" (device_id), der Server
 * übersetzt intern auf den Hash. Fehler werden geschluckt (best-effort): der
 * lokale Block greift sofort, die Server-Spiegelung folgt im Hintergrund. 2943:
 * Scheitert sie, bleibt der Wunsch vorgemerkt und wird beim nächsten Start, beim
 * Wieder-Online-Gehen und bei jedem weiteren Block/Unblock erneut versucht.
 */
import { signData } from '@/app/auth/crypto';
import { loadIdentity, getSigningKey } from '@/app/auth/identity';
import { readLocal, writeLocal, dropLocal, localKey } from '@/app/lib/local-store';

const BASE = (import.meta as unknown as { env?: { VITE_SIGNALING_HTTP_URL?: string } }).env?.VITE_SIGNALING_HTTP_URL ?? '';
const JSON_HEADERS = { 'Content-Type': 'application/json' } as const;

// ── 2943 (H LOW 10): retry of the server mirror ──────────────────────────────
//
// The server ban used to be fire-and-forget: one failed POST (offline, 5xx,
// 429) and the "new profile of the same person writes me" hole stayed open
// until the next block/unblock of that very person — which never comes. Now a
// failed mirror is remembered (latest wish per target wins: set or revoke) and
// retried on the next start, when the device comes back online, and on every
// later block/unblock. A definite answer (2xx, or a 4xx other than 408/429)
// ends the attempt — retrying a refused request would only loop.
const PENDING_BANS_KEY = localKey('aregoland_contact_ban_pending', {
  stays: 'transport',
  why: 'Warteschlange der noch nicht beim Server gespiegelten Kontakt-Blocks, bis er antwortet.',
});
const MAX_PENDING_BANS = 200;
const PENDING_BAN_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

type PendingBan = { target: string; op: 'set' | 'revoke'; at: number };

function loadPendingBans(): PendingBan[] {
  try {
    const raw = JSON.parse(readLocal(PENDING_BANS_KEY) ?? '[]');
    if (!Array.isArray(raw)) return [];
    const now = Date.now();
    return raw.filter((e): e is PendingBan =>
      !!e && typeof e.target === 'string' && !!e.target
      && (e.op === 'set' || e.op === 'revoke')
      && typeof e.at === 'number' && now - e.at < PENDING_BAN_MAX_AGE_MS);
  } catch {
    return [];
  }
}

function savePendingBans(list: PendingBan[]): void {
  if (list.length === 0) { dropLocal(PENDING_BANS_KEY); return; }
  writeLocal(PENDING_BANS_KEY, JSON.stringify(list.slice(-MAX_PENDING_BANS)));
}

/** Remember the open server wish for `target` (replaces an older one). */
function notePendingBan(target: string, op: 'set' | 'revoke'): PendingBan {
  const entry: PendingBan = { target, op, at: Date.now() };
  savePendingBans([...loadPendingBans().filter((e) => e.target !== target), entry]);
  return entry;
}

/** Forget exactly this wish — not a newer one noted for the same target meanwhile. */
function settlePendingBan(entry: PendingBan): void {
  const list = loadPendingBans();
  const rest = list.filter((e) => !(e.target === entry.target && e.op === entry.op && e.at === entry.at));
  if (rest.length !== list.length) savePendingBans(rest);
}

/** 2xx = done; 408/429/5xx/network = try again later; any other 4xx = final. */
function isRetryable(status: number | null): boolean {
  return status === null || status === 408 || status === 429 || status >= 500;
}

let retryRunning = false;
/**
 * Retries every remembered server mirror once. Called on start (below), when
 * the device comes back online, and before each new block/unblock.
 */
export async function retryPendingContactBans(): Promise<void> {
  if (retryRunning) return;
  retryRunning = true;
  try {
    for (const e of loadPendingBans()) {
      const status = await sendBan(e.target, e.op);
      // Only this wish is settled — a newer block/unblock noted meanwhile stays.
      if (!isRetryable(status)) settlePendingBan(e);
      if (status === null) break; // offline — the rest would fail the same way
    }
  } finally {
    retryRunning = false;
  }
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  try {
    window.addEventListener('online', () => { void retryPendingContactBans(); });
    // "Retry on next start": once, a little after boot (identity and network settle).
    const boot = setTimeout(() => { if (loadIdentity()) void retryPendingContactBans(); }, 15_000) as unknown as { unref?: () => void };
    boot?.unref?.(); // Node (tests): do not hold the process open
  } catch { /* SSR/tests */ }
}

/** One signed request; the HTTP status, or null on a network error / no identity. */
async function sendBan(targetDeviceId: string, op: 'set' | 'revoke'): Promise<number | null> {
  const identity = loadIdentity();
  if (!identity) return null;
  try {
    const timestamp = Date.now();
    const canonical = `contact-ban-${op}|${identity.deviceId}|${targetDeviceId}|${timestamp}`;
    const signature = await signData(getSigningKey(identity), canonical);
    const res = await fetch(`${BASE}/contact-ban${op === 'revoke' ? '/revoke' : ''}`, {
      method: 'POST',
      headers: { ...JSON_HEADERS, 'x-aregoland-id': identity.deviceId },
      body: JSON.stringify({ target_id: targetDeviceId, signature, timestamp, blocker_public_key_jwk: identity.publicKeyJwk }),
    });
    return res.status;
  } catch {
    return null;
  }
}

/**
 * Hebt den Block für `targetDeviceId` server-seitig auf EUDI-Ebene. Best-effort:
 * liefert true bei Erfolg, false sonst (der lokale Block bleibt davon unberührt).
 */
export async function registerContactBan(targetDeviceId: string): Promise<boolean> {
  const identity = loadIdentity();
  if (!identity || !targetDeviceId || targetDeviceId === identity.deviceId) return false;
  return mirror(targetDeviceId, 'set');
}

/** Hebt den server-seitigen EUDI-Block für `targetDeviceId` wieder auf. */
export async function revokeContactBan(targetDeviceId: string): Promise<boolean> {
  const identity = loadIdentity();
  if (!identity || !targetDeviceId) return false;
  return mirror(targetDeviceId, 'revoke');
}

async function mirror(targetDeviceId: string, op: 'set' | 'revoke'): Promise<boolean> {
  // The newest wish replaces any older open one for this target (block after
  // unblock or the other way round) — remembered BEFORE sending, so a crash
  // mid-request still leaves it queued.
  const entry = notePendingBan(targetDeviceId, op);
  const status = await sendBan(targetDeviceId, op);
  const ok = status !== null && status >= 200 && status < 300;
  if (!isRetryable(status)) settlePendingBan(entry);
  if (ok) void retryPendingContactBans();
  return ok;
}
