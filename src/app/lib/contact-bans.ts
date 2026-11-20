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
import { localKey } from '@/app/lib/local-store';
import { peopleAct, peopleAsk } from '@/app/lib/core/people-core';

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
// Declared here for the door list (card 0.78); the core names the key itself.
// 3882a: the queue's rules run in the core (card 4, `core/src/cards/people/
// bans.rs`): the newest wish per target, 30 days, at most 200, settled only
// exactly; the request, the network and the retry's timing stay here.
void PENDING_BANS_KEY;

type PendingBan = { target: string; op: 'set' | 'revoke'; at: number };

function loadPendingBans(): PendingBan[] {
  return JSON.parse(peopleAsk<string>('bans', { q: 'pending' })) as PendingBan[];
}

/** Remember the open server wish for `target` (replaces an older one). */
function notePendingBan(target: string, op: 'set' | 'revoke'): PendingBan {
  return JSON.parse(peopleAct<string>('bans', { op: 'note', target, kind: op })) as PendingBan;
}

/** Forget exactly this wish — not a newer one noted for the same target meanwhile. */
function settlePendingBan(entry: PendingBan): void {
  peopleAct('bans', { op: 'settle', entry: JSON.stringify(entry) });
}

/** 2xx = done; 408/429/5xx/network = try again later; any other 4xx = final (the core's, `bans.rs`). */
function banAfter(status: number | null): { ok: boolean; settle: boolean; retryOthers: boolean; stop: boolean } {
  return peopleAsk('small', { q: 'banAfter', status });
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
      // 4458af (core `small`, `banAfter`): only this wish is settled — a newer
      // block/unblock noted meanwhile stays; offline, the rest would fail the same way.
      const after = banAfter(status);
      if (after.settle) settlePendingBan(e);
      if (after.stop) break;
    }
  } finally {
    retryRunning = false;
  }
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  try {
    window.addEventListener('online', () => { void retryPendingContactBans(); });
    // "Retry on next start": once, a little after boot (identity and network settle).
    // Start-up scheduling (armed at module load, before the core stands), not a people rule.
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
    // 4458af: the signed form and the endpoint are the core's (`small`, `banWire`).
    const wire = peopleAsk<{ canonical: string; path: string }>('small', { q: 'banWire', op, me: identity.deviceId, target: targetDeviceId, ts: timestamp });
    const signature = await signData(getSigningKey(identity), wire.canonical);
    const res = await fetch(`${BASE}${wire.path}`, {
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
  // 4458af (core `banMay`): never on myself.
  if (!peopleAsk<boolean>('small', { q: 'banMay', op: 'set', me: loadIdentity()?.deviceId ?? null, target: targetDeviceId ?? '' })) return false;
  return mirror(targetDeviceId, 'set');
}

/** Hebt den server-seitigen EUDI-Block für `targetDeviceId` wieder auf. */
export async function revokeContactBan(targetDeviceId: string): Promise<boolean> {
  if (!peopleAsk<boolean>('small', { q: 'banMay', op: 'revoke', me: loadIdentity()?.deviceId ?? null, target: targetDeviceId ?? '' })) return false;
  return mirror(targetDeviceId, 'revoke');
}

async function mirror(targetDeviceId: string, op: 'set' | 'revoke'): Promise<boolean> {
  // The newest wish replaces any older open one for this target (block after
  // unblock or the other way round) — remembered BEFORE sending, so a crash
  // mid-request still leaves it queued.
  const entry = notePendingBan(targetDeviceId, op);
  const status = await sendBan(targetDeviceId, op);
  // 4458af (core `banAfter`): only a 2xx is success; a success sends the other waiting wishes.
  const after = banAfter(status);
  if (after.settle) settlePendingBan(entry);
  if (after.retryOthers) void retryPendingContactBans();
  return after.ok;
}
