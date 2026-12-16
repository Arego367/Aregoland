/**
 * 3534d: the 1:1 sessions on Olm (vodozemac, `core/`) — since 3534g the only
 * ones (the Signal port is gone). Its callers: p2p-manager (the live line),
 * the space sync and the sender-key share (`one-to-one.ts`). What this module
 * gives them:
 *
 *  - one Olm account per identity (the same scope as the identity store,
 *    `identity-scope.ts`), made on first use with its first fallback key and
 *    kept in `aregoland-olm[.<id>]` (`store.ts`);
 *  - `olmEncrypt` / `olmDecrypt` per peer id, bytes in, `(type, body)` out —
 *    0 = pre-key message (opens a session), 1 = normal;
 *  - the text envelope `{t:'olm', type, body}` (body base64) for the relay
 *    paths; the data channel's binary frame has its own type bytes
 *    (`wire-frame.ts`, `OLM_FRAME_TYPE_PRE_KEY`/`_NORMAL`).
 *
 * WHO OPENED A SESSION is decided before anything is stored, by the rule
 * the Signal store had (2943, {@link decideOlmTrust}): the Curve25519 identity
 * key in a pre-key message must be the one the peer's account-signed bundle
 * carries (`bundle.olm.identityKey`, checked by `verifyPeerBundle`); without a
 * bundle only a key bound before counts, or a live first-use grant
 * (`allowOlmFirstUseFor`). A bundle with another key re-anchors the peer: its
 * old sessions go.
 *
 * A STALE FALLBACK KEY: vodozemac keeps the current and the previous fallback
 * key (measured, `core/src/olm.rs`); a pre-key message on an older one cannot
 * be opened and throws `OlmStaleKeyError`, so the caller can hand the sender
 * a fresh bundle instead of dropping the message silently (3534e).
 *
 * Every state change is on disk before its ciphertext is handed out (the
 * 3425bh rule the Signal store had): `olmEncrypt` resolves only after the
 * session pickle was written.
 */

import { loadOlm, OLM_NORMAL, OLM_PRE_KEY, type OlmAccount, type OlmSession } from './index';
import { OLM_STORES, olmDbName, olmDelete, olmGet, olmPut, type OlmAccountRecord, type OlmPeerSessions } from './store';
import { getLearnedBundle } from '@/app/lib/signal/peer-bundle-store';
import { identityFor } from '@/app/lib/identities/resolver';
import { bytesToBase64 } from '@/app/lib/wire-frame';
import { CoreCard, actCard, queryCard } from '@/app/lib/core/app-core';

/*
 * 4930c: the decisions of this module are the core's (card App part `olm`,
 * `core/src/cards/app/olm_rules.rs`, card 0 0.134.8): the trust rule, the
 * re-anchor, which session encrypts, a message's kind, a stale fallback key,
 * the restart, the sessions kept (5986g: the cap cut and the front move), the
 * repair gate, the first-use grants (5306)
 * and the text envelope's form. Here stay the vodozemac calls, the pickles
 * and their store and the per-peer chain.
 */
function olmAsk<T>(q: string, a: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.App, { olm: { q, a: JSON.stringify(a) } });
}
function olmAct(op: string, a: Record<string, unknown>): void {
  actCard(CoreCard.App, { olm: { op, a: JSON.stringify(a) } });
}

/** Sessions kept per peer; the oldest goes when a new one opens (the core's value). */
export const olmSessionsKept = (): number => olmAsk<number>('kept', {});

/**
 * 5986g: the cap cut before a save — how many of the peer's sessions (newest
 * first) stay, and the `lastUsed` stamp each kept one is stored with.
 */
export function olmSessionCut(count: number, now: number): { keep: number; lastUsed: number[] } {
  return olmAsk<{ keep: number; lastUsed: number[] }>('cut', { count, now });
}

/**
 * 5986g: the front move — the order of the peer's sessions after the one at
 * `at` read a message (that one first, the rest as they stood).
 */
export function olmSessionFront(count: number, at: number): number[] {
  return olmAsk<number[]>('front', { count, at });
}
/** Puts the session at `at` first, in place (the live map holds this list). */
function moveFront(sessions: OlmSession[], at: number): void {
  const order = olmSessionFront(sessions.length, at);
  const next = order.map((j) => sessions[j]);
  sessions.splice(0, sessions.length, ...next);
}

/** No session and no bundle with Olm keys for that peer — nothing to open one with. */
export class OlmNoSessionError extends Error {
  constructor(readonly peer: string) { super('olm_no_session'); this.name = 'OlmNoSessionError'; }
}
/** The pre-key message names an identity key not bound to the sender id. */
export class OlmUntrustedError extends Error {
  constructor(readonly peer: string) { super('olm_untrusted_identity'); this.name = 'OlmUntrustedError'; }
}
/** A pre-key message on a fallback key this account no longer has — the sender needs a fresh bundle. */
export class OlmStaleKeyError extends Error {
  constructor(readonly peer: string, detail: string) { super(`olm_stale_key: ${detail}`); this.name = 'OlmStaleKeyError'; }
}

export interface OlmIdentity {
  identityId: string | null;
  dbName: string;
  account: OlmAccount;
  record: OlmAccountRecord;
  /** True only for the run that made this account. */
  isNew: boolean;
}

const identities = new Map<string, Promise<OlmIdentity>>();
const memoKey = (identityId: string | null) => identityId ?? '';

/**
 * The identity's Olm account, loaded or made once per page (memoised like
 * `initializeSignal`: parallel first calls on a fresh device must not each
 * make an account of their own).
 */
export function initializeOlm(identityId: string | null = identityFor()): Promise<OlmIdentity> {
  const key = memoKey(identityId);
  let p = identities.get(key);
  if (!p) {
    p = loadOrCreate(identityId).catch((err) => { identities.delete(key); throw err; });
    identities.set(key, p);
  }
  return p;
}

async function loadOrCreate(identityId: string | null): Promise<OlmIdentity> {
  const olm = await loadOlm();
  const dbName = olmDbName(identityId);
  const stored = await olmGet<OlmAccountRecord>(dbName, OLM_STORES.account, 'account');
  if (stored) {
    // A pickle that does not open is not replaced by a new account here: that
    // would be a new identity for every contact. The error goes up.
    const account = olm.OlmAccount.fromPickle(stored.pickle, stored.pickleKey);
    return { identityId, dbName, account, record: stored, isNew: false };
  }
  const account = new olm.OlmAccount();
  account.generateFallbackKey();
  const pickleKey = crypto.getRandomValues(new Uint8Array(32));
  const record: OlmAccountRecord = { pickle: account.pickle(pickleKey), pickleKey, fallbackCreatedAt: Date.now() };
  await olmPut(dbName, OLM_STORES.account, 'account', record);
  return { identityId, dbName, account, record, isNew: true };
}

async function saveAccount(id: OlmIdentity): Promise<void> {
  id.record = { ...id.record, pickle: id.account.pickle(id.record.pickleKey) };
  await olmPut(id.dbName, OLM_STORES.account, 'account', id.record);
}

/** The keys the bundle carries: identity key and current fallback key. */
export async function olmPublicKeys(identityId: string | null = identityFor()): Promise<{ identityKey: string; fallbackKey: string; fallbackCreatedAt: number }> {
  const id = await initializeOlm(identityId);
  const fallbackKey = id.account.fallbackKey();
  if (!fallbackKey) throw new Error('olm_no_fallback_key');
  return { identityKey: id.account.curve25519Key(), fallbackKey, fallbackCreatedAt: id.record.fallbackCreatedAt };
}

/**
 * A new fallback key (the weekly rotation, beside the signed pre-key). The
 * previous one stays usable for peers still holding the older bundle.
 */
export async function rotateOlmFallbackKey(identityId: string | null = identityFor()): Promise<string> {
  const id = await initializeOlm(identityId);
  const key = id.account.generateFallbackKey();
  if (!key) throw new Error('olm_no_fallback_key');
  id.record = { ...id.record, fallbackCreatedAt: Date.now() };
  await saveAccount(id);
  return key;
}

// ── per peer: one operation at a time ───────────────────────────────────────

const chains = new Map<string, Promise<unknown>>();
const live = new Map<string, OlmSession[]>();

function serial<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const next = (chains.get(key) ?? Promise.resolve()).catch(() => {}).then(fn);
  chains.set(key, next);
  void next.finally(() => { if (chains.get(key) === next) chains.delete(key); }).catch(() => {});
  return next;
}

async function loadSessions(id: OlmIdentity, peer: string): Promise<OlmSession[]> {
  const key = `${id.dbName}\u0000${peer}`;
  const cached = live.get(key);
  if (cached) return cached;
  const olm = await loadOlm();
  const rec = await olmGet<OlmPeerSessions>(id.dbName, OLM_STORES.sessions, peer);
  const sessions: OlmSession[] = [];
  for (const s of rec?.sessions ?? []) {
    try { sessions.push(olm.OlmSession.fromPickle(s.pickle, id.record.pickleKey)); } catch { /* unreadable: dropped at the next save */ }
  }
  live.set(key, sessions);
  return sessions;
}

async function saveSessions(id: OlmIdentity, peer: string, sessions: OlmSession[]): Promise<void> {
  const cut = olmSessionCut(sessions.length, Date.now());
  const kept = sessions.slice(0, cut.keep);
  for (const dropped of sessions.slice(cut.keep)) dropped.free();
  sessions.length = kept.length;
  live.set(`${id.dbName}\u0000${peer}`, sessions);
  const rec: OlmPeerSessions = { sessions: kept.map((s, i) => ({ pickle: s.pickle(id.record.pickleKey), lastUsed: cut.lastUsed[i] })) };
  await olmPut(id.dbName, OLM_STORES.sessions, peer, rec);
}

async function dropSessions(id: Pick<OlmIdentity, 'dbName'>, peer: string): Promise<void> {
  const key = `${id.dbName}\u0000${peer}`;
  for (const s of live.get(key) ?? []) s.free();
  live.delete(key);
  await olmDelete(id.dbName, OLM_STORES.sessions, peer);
}

// ── trust (2943's rule, for Olm identity keys) ──────────────────────────────

/**
 * The live P2P path may admit ONE peer whose bundle is unknown for a first,
 * unbound identity key — single use, for the core's `olmFirstUseMs()` (2943
 * C4; the grants and their rule are the core's since 5306, kept per identity).
 */
export function allowOlmFirstUseFor(peer: string, identityId: string | null = identityFor(), now = Date.now()): void {
  olmAct('grant', { id: identityId ?? null, peer, now });
}

/** Whether a live first-use grant covers this address: the granted peer's bare name or its device-1 address. */
export function olmFirstUseAdmits(peer: string, identityId: string | null = identityFor(), now = Date.now()): boolean {
  return olmAsk<boolean>('firstUse', { id: identityId ?? null, peer, now });
}

/** How long a first-use grant stands (the core's value). */
export const olmFirstUseMs = (): number => olmAsk<number>('firstUseMs', {});

/**
 * The trust rule, pure for the smoke test — the Signal store's
 * `decideIdentityTrust` (2943) with keys as base64: a bundle decides when there is one, else
 * a key bound before, else only a first-use grant.
 */
export function decideOlmTrust(key: string, bundleKey: string | null, bound: string | null, firstUseAllowed = false): boolean {
  return olmAsk<boolean>('trust', { key, bundleKey, bound, firstUse: firstUseAllowed });
}

/** The Olm identity key the peer's learned bundle carries, if any. */
async function bundleOlmKey(peer: string): Promise<{ identityKey: string; fallbackKey: string } | null> {
  try {
    const b = await getLearnedBundle(peer);
    return b?.olm ? { identityKey: b.olm.identityKey, fallbackKey: b.olm.fallbackKey } : null;
  } catch {
    return null;
  }
}

/** Binds `key` to the peer; a different key than before drops the old sessions (re-anchor). */
async function bind(id: OlmIdentity, peer: string, key: string): Promise<void> {
  const before = (await olmGet<string>(id.dbName, OLM_STORES.trusted, peer)) ?? null;
  const step = olmAsk<'same' | 'bind' | 'rebind'>('anchor', { before, key });
  if (step === 'same') return;
  if (step === 'rebind') await dropSessions(id, peer);
  await olmPut(id.dbName, OLM_STORES.trusted, peer, key);
}

// ── encrypt / decrypt ───────────────────────────────────────────────────────

/**
 * 3534e — the chooser's question: can this identity talk Olm to the peer?
 * Yes when the peer's learned bundle carries Olm keys (a device that runs the
 * core) or a session with it already stands. Any failure — the module does not
 * load here — is a no: the caller stays on the Signal port.
 */
export async function olmUsableFor(peer: string, identityId: string | null = identityFor()): Promise<boolean> {
  try {
    if (olmAsk<'yes' | 'sessions'>('usable', { bundle: !!(await bundleOlmKey(peer)) }) === 'yes') {
      await initializeOlm(identityId);
      return true;
    }
    return await hasOlmSession(peer, identityId);
  } catch {
    return false;
  }
}

/**
 * 4703s: what this side holds for the peer — for the diagnostics line of a
 * frame that did not open (`olm frame unreadable`). Counts and yes/no only:
 * how many sessions, whether its learned bundle carries Olm keys, whether an
 * identity key is bound. No key, no content.
 */
export async function olmPeerState(peer: string, identityId: string | null = identityFor()): Promise<{ sessions: number; bundle: boolean; bound: boolean }> {
  const id = await initializeOlm(identityId);
  return serial(`${id.dbName}\u0000${peer}`, async () => ({
    sessions: (await loadSessions(id, peer)).length,
    bundle: !!(await bundleOlmKey(peer)),
    bound: !!(await olmGet<string>(id.dbName, OLM_STORES.trusted, peer)),
  }));
}

/**
 * 4703v: opens a FRESH outbound session with the peer from its learned bundle
 * and puts it first, so the next `olmEncrypt` goes on it — a pre-key message
 * the peer can always read (it is on its own fallback key). For a line where
 * the peer keeps sending on a session we lack while our newest one may be one
 * it lacks: re-using that one, the repair itself stayed unreadable (measured
 * 13.11.2026, several pairs, `sessions=2`).
 *
 * 5269c: the sessions we hold STAY (only the cap, `olmSessionsKept()`, cuts
 * the oldest). Until then the fresh start dropped them all — and with them the one
 * the peer was about to send on. Measured 22.11.2026 (reports #297, #299–#301,
 * Emma ↔ 1002X during a video call): the call's signals go over the server
 * relay, the repair over the data channel, and the two are not ordered. A
 * signal sealed on our old session reached the peer after our fresh pre-key
 * message; reading it moved that old session back to the peer's front, and
 * every frame of the peer after it went on a session we had just thrown away
 * (×31682 unreadable in 30 s, a Circle catch-up streaming its chunks). Kept,
 * that session still opens here, and the line meets again on whichever
 * session the peer sends.
 *
 * `false` when there is no bundle with Olm keys — nothing to open one with,
 * and then nothing changes.
 */
export async function olmStartFresh(peer: string, identityId: string | null = identityFor()): Promise<boolean> {
  const id = await initializeOlm(identityId);
  return serial(`${id.dbName}\u0000${peer}`, async () => {
    const bundle = await bundleOlmKey(peer);
    if (!bundle) return false;
    // A bundle with another identity key re-anchors the peer first (as `olmEncrypt`).
    const before = (await olmGet<string>(id.dbName, OLM_STORES.trusted, peer)) ?? null;
    if (olmAsk<string>('anchor', { before, key: bundle.identityKey }) !== 'same') await bind(id, peer, bundle.identityKey);
    const sessions = await loadSessions(id, peer);
    sessions.unshift(id.account.createOutboundSession(bundle.identityKey, bundle.fallbackKey));
    await saveSessions(id, peer, sessions);
    return true;
  });
}

// ── 5034c: a session the peer just opened is kept ──────────────────────────

/**
 * 5034c: when the live line may start a FRESH Olm session with a peer that
 * sends on a session we lack (the receiving half of 4703s/4703v).
 *
 * A fresh start drops every session we hold with the peer. Measured
 * 17.11.2026 (reports #263, #264, #266): the peer had just opened a new
 * session on us („peer started a new Olm session"), then one of its frames
 * sent before that — still in flight on its old session — came in, and the
 * repair dropped the new session the peer was now sending on. Every further
 * frame of the peer was unreadable (×27, ×91), both sides repaired against
 * each other, and calls and receipts on that line went down meanwhile.
 *
 * So: while the peer's own new session is younger than
 * `olmPeerNewSessionKeepMs()`, a frame on a session we lack is a leftover —
 * the session the peer opened stays, nothing is dropped. The peer's newest
 * session is what it sends on; what went on its old one the receipts resend.
 *
 * Kept per peer (not per channel): a reconnect within the window must not
 * reopen the drop — on #263 the channel came back 35 s after the peer's
 * restart and the repair dropped its session again.
 */
/** How long a session the peer opened on us is safe from our fresh start (the core's value). */
export const olmPeerNewSessionKeepMs = (): number => olmAsk<number>('keepMs', {});

/** The peer opened a session on us (a pre-key frame of it opened, new or known). */
export function notePeerOpenedSession(identityId: string | null | undefined, peer: string, now: number): void {
  olmAct('peerOpened', { id: identityId ?? null, peer, now });
}

/**
 * For a normal frame of the peer that no session of ours opens: `fresh` = drop
 * ours and open a new one (4703v); `keep` = the peer's own new session is
 * young, the frame is a leftover of its old one — drop nothing.
 */
export function olmRepairFor(identityId: string | null | undefined, peer: string, now: number): 'fresh' | 'keep' {
  return olmAsk<'fresh' | 'keep'>('repair', { id: identityId ?? null, peer, now });
}

/** Test seam. */
export function resetOlmRepairGateForTest(): void {
  olmAct('repairReset', {});
}

/** Whether a session with the peer exists (one can be used without a bundle). */
export async function hasOlmSession(peer: string, identityId: string | null = identityFor()): Promise<boolean> {
  const id = await initializeOlm(identityId);
  return serial(`${id.dbName}\u0000${peer}`, async () => (await loadSessions(id, peer)).length > 0);
}

/**
 * Encrypts for the peer: on its newest session, or on a new one opened from
 * its learned bundle's Olm keys. Throws `OlmNoSessionError` when neither
 * exists. Resolves after the new state is on disk.
 */
export async function olmEncrypt(
  peer: string,
  plaintext: Uint8Array,
  identityId: string | null = identityFor(),
  /**
   * 3510co: the peer's Olm keys, checked by the caller — for a house node,
   * whose keys come from its bundle checked against the house grant
   * (`verifyNodeOlmBundle`), not from a learned device bundle.
   */
  givenKeys: { identityKey: string; fallbackKey: string } | null = null,
): Promise<{ type: number; body: Uint8Array }> {
  const id = await initializeOlm(identityId);
  return serial(`${id.dbName}\u0000${peer}`, async () => {
    const bundle = givenKeys ?? await bundleOlmKey(peer);
    let sessions = await loadSessions(id, peer);
    if (bundle) {
      // A bundle with another identity key re-anchors the peer first.
      const before = (await olmGet<string>(id.dbName, OLM_STORES.trusted, peer)) ?? null;
      if (olmAsk<string>('anchor', { before, key: bundle.identityKey }) !== 'same') {
        await bind(id, peer, bundle.identityKey);
        sessions = await loadSessions(id, peer);
      }
    }
    const plan = olmAsk<'use' | 'open' | 'none'>('encPlan', { bundle: !!bundle, sessions: sessions.length });
    if (plan === 'none') throw new OlmNoSessionError(peer);
    if (plan === 'open') sessions.unshift(id.account.createOutboundSession(bundle!.identityKey, bundle!.fallbackKey));
    const out = sessions[0].encrypt(plaintext);
    const result = { type: out.messageType, body: out.body };
    out.free();
    await saveSessions(id, peer, sessions);
    return result;
  });
}

/**
 * Decrypts a message of the peer. A normal message is tried on every session
 * of the peer; a pre-key message on the session it belongs to, else it opens
 * a new one — only for an identity key bound to the peer (see the head).
 */
export async function olmDecrypt(
  peer: string,
  message: { type: number; body: Uint8Array },
  identityId: string | null = identityFor(),
  /**
   * 3510cy: the peer's Olm identity key, checked by the caller — for a house
   * node, from its bundle checked against the house grant
   * (`verifyNodeOlmBundle`), which no learned device bundle carries. It
   * decides a first message like a bundle does.
   */
  trustedKey: string | null = null,
  /**
   * 4703s: set to `true` when this message opened a new session beside
   * sessions that stood before — the peer started over (it lost ours). The
   * live line resends what is still unacknowledged at once: it went on a
   * session the peer no longer has.
   */
  info?: { restarted?: boolean },
): Promise<Uint8Array> {
  const id = await initializeOlm(identityId);
  const olm = await loadOlm();
  return serial(`${id.dbName}\u0000${peer}`, async () => {
    const sessions = await loadSessions(id, peer);
    const kind = olmAsk<'normal' | 'prekey' | 'bad'>('kind', { type: message.type });
    if (kind === 'normal') {
      for (let i = 0; i < sessions.length; i++) {
        let plain: Uint8Array;
        try { plain = sessions[i].decrypt(OLM_NORMAL, message.body); } catch { continue; }
        moveFront(sessions, i);
        await saveSessions(id, peer, sessions);
        return plain;
      }
      throw new OlmNoSessionError(peer);
    }
    if (kind === 'bad') throw new Error(`olm_message_type ${message.type}`);
    for (let i = 0; i < sessions.length; i++) {
      if (!sessions[i].matchesPreKey(message.body)) continue;
      const plain = sessions[i].decrypt(OLM_PRE_KEY, message.body);
      moveFront(sessions, i);
      await saveSessions(id, peer, sessions);
      return plain;
    }
    const senderKey = olm.preKeyIdentityKey(message.body);
    const bundleKey = trustedKey ?? (await bundleOlmKey(peer))?.identityKey ?? null;
    const bound = (await olmGet<string>(id.dbName, OLM_STORES.trusted, peer)) ?? null;
    if (!decideOlmTrust(senderKey, bundleKey, bound, olmFirstUseAdmits(peer, identityId))) {
      throw new OlmUntrustedError(peer);
    }
    let inbound;
    try {
      inbound = id.account.createInboundSession(senderKey, message.body);
    } catch (err) {
      const text = String((err as Error)?.message ?? err);
      // vodozemac: „The pre-key message contained an unknown one-time key" —
      // with fallback keys only, that is a key rotated away.
      if (olmAsk<string>('inboundError', { text }) === 'stale') throw new OlmStaleKeyError(peer, text);
      throw err;
    }
    olmAct('spend', { id: identityId ?? null, peer }); // a grant is spent by the session it allowed
    const plain = inbound.plaintext;
    const session = inbound.takeSession();
    inbound.free();
    if (!session) throw new Error('olm_inbound_without_session');
    await bind(id, peer, senderKey);
    const current = await loadSessions(id, peer);
    if (olmAsk<boolean>('restarted', { info: !!info, before: current.length })) info!.restarted = true;
    current.unshift(session);
    await saveSessions(id, peer, current);
    await saveAccount(id);
    return plain;
  });
}

/** The sender's identity key in a pre-key message (the space-sync sender binding). */
export async function olmPreKeyIdentityKey(body: Uint8Array): Promise<string | null> {
  const olm = await loadOlm();
  try { return olm.preKeyIdentityKey(body); } catch { return null; }
}

/**
 * Forgets the peer's sessions and bound key — 3534f: called when the person
 * is removed as a contact (`contacts.ts`) and when an own device is forgotten
 * (`account-devices.ts`). A message on the removed device's old session can
 * no longer be read; a new first message from it is judged afresh by its
 * account-signed bundle, and its content by the gates above (stranger, roster),
 * as for any device. Needs no WebAssembly: it only deletes what is stored.
 */
export async function dropOlmPeer(peer: string, identityId: string | null = identityFor()): Promise<void> {
  if (!peer) return;
  const dbName = olmDbName(identityId);
  await serial(`${dbName}\u0000${peer}`, async () => {
    await dropSessions({ dbName }, peer);
    await olmDelete(dbName, OLM_STORES.trusted, peer);
  });
}

// ── the text envelope (relay paths) ─────────────────────────────────────────

export interface OlmTextMessage { t: 'olm'; type: number; body: string }

export function isOlmMessage(msg: unknown): msg is OlmTextMessage {
  // Only the three members the rule reads cross (a message may carry a long body).
  const v = msg as { t?: unknown; type?: unknown; body?: unknown } | null | undefined;
  return olmAsk<boolean>('isText', { m: v == null ? null : { t: v.t, type: v.type, body: v.body } });
}

export async function olmEncryptText(
  peer: string,
  plaintext: string,
  identityId: string | null = identityFor(),
  givenKeys: { identityKey: string; fallbackKey: string } | null = null,
): Promise<OlmTextMessage> {
  const out = await olmEncrypt(peer, new TextEncoder().encode(plaintext), identityId, givenKeys);
  return { t: 'olm', type: out.type, body: bytesToBase64(out.body) };
}

export async function olmDecryptText(
  peer: string,
  msg: OlmTextMessage,
  identityId: string | null = identityFor(),
  trustedKey: string | null = null,
): Promise<string> {
  const binary = atob(msg.body);
  const body = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(await olmDecrypt(peer, { type: msg.type, body }, identityId, trustedKey));
}
