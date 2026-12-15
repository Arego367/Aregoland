/**
 * Device-sync vectors (N2, 3642k): the own-device sync channel of
 * `src/app/lib/device-sync.ts` and its pair rooms (`device-sync-mesh.ts`).
 *
 * The crypto of device-sync is not exported — `deriveSyncMaterial`,
 * `encryptEvent`, `sealAck`, the manager's `encodeEnvelope`, `sendAck` and
 * `handleIncomingFrame` are module-private or private methods. So this writer
 * does what the smoke tests do with such code (`scripts/native-shared/kit/source-reader.mjs`):
 * it cuts each function out of the file as it stands and runs it, every free
 * name bound to the module's own constants and helpers (cut the same way) or
 * to a small stand-in for what is not crypto (local store, outbox, logging).
 * Nothing in `src/` is patched; a change of those functions changes the vectors.
 *
 * What is NOT run here: `startOnce` (it builds the WebRTC mesh, timers and
 * registry fetches) — the vectors set the keys directly from the eudi hash and
 * account secret it would read.
 *
 * Since 3996e the key, the envelope, its binding and the sealed receipt are
 * the core's (card 2, part `sync`): the manager's methods ask it, and each
 * stand-in manager sets its keys there before it acts (the core holds one key
 * pair, the web had one CryptoKey per manager). The randomness is still the
 * web's (the wire id, then the IV), so the file did not change; its `sources`
 * line names the functions as they stood when it was first written. The
 * legacy envelope (no `_bind`, the old `encryptEvent`) is sealed here with
 * node's WebCrypto from the same IV draw.
 */
import { readFileSync } from 'node:fs';
import { hkdfSync } from 'node:crypto';
import { cut, drive } from '../kit/source-reader.mjs';
import { hex, installEnv, pattern, sha256hex } from './env';
import { actCard, queryCard, CoreCard } from '../../../src/app/lib/core/app-core';
import { frameAdmit, receiptPlan } from '../../../src/app/lib/device-sync-receive';

const SYNC = 'src/app/lib/device-sync.ts';
const MESH = 'src/app/lib/device-sync-mesh.ts';

const PHONE = 'AL-SYNC-PHONE-0001';
const LAPTOP = 'AL-SYNC-LAPTOP-0002';
/** The account anchor as the app stores it: lowercase hex of a SHA-256. */
const EUDI_HASH = sha256hex(pattern(32, 60));
/** The account secret in the form `generateAccountSecret` makes: base64url of 32 random bytes. */
const ACCOUNT_SECRET = Buffer.from(pattern(32, 61)).toString('base64url');
const PREV_ACCOUNT_SECRET = Buffer.from(pattern(32, 62)).toString('base64url');

const UPSERT = {
  type: 'sync_change', pot: 'contacts', op: 'upsert', id: 'c-0001',
  item: { id: 'c-0001', name: 'Jörg Ünal', tags: ['familie', 'nähe'], note: 'Ä"\\/ <>&', n: 3, ok: true, none: null },
  updatedAt: '2026-10-21T11:59:00.000Z', at: 1792583940000, origin: 'Telefon', ts: '2026-10-21T12:00:00.000Z',
};
const RESEND = { ...UPSERT, vol: true };
const REMOVE = {
  type: 'sync_change', pot: 'contacts', op: 'remove', id: 'c-0002',
  updatedAt: '2026-10-21T11:58:00.000Z', origin: 'Telefon', ts: '2026-10-21T12:00:00.000Z',
};
const STATE_REQUEST = { type: 'sync_state_request', since: null, ts: '2026-10-21T12:00:00.000Z' };

// ── The module's own code, cut out of the files ─────────────────────────────

/** The derivation's inputs (`formats::device_sync`, unchanged since 662). */
const HKDF_INFO_VERSION = 'v1';
const HKDF_SALT_KEY = 'aregoland-device-sync-key';

type Fn = (...a: never[]) => unknown;

function load() {
  const store = new Map<string, string>();
  const outboxRemoved: string[] = [];
  const scope: Record<string, unknown> = {
    // Not crypto: the local store, the outbox, logging, the clock clamp.
    readLocal: (k: string) => (store.has(k) ? store.get(k)! : null),
    writeLocal: (k: string, v: string) => { store.set(k, v); return true; },
    removeDeviceSyncOutbox: (id: string) => { outboxRemoved.push(id); },
    logDiag: () => undefined,
    diagShortId: (x: string) => x,
    clampFutureTimestamps: () => undefined,
    isSnapshotEvent: () => false,
    getPrevAccountSecret: () => null,
    handleRotationFrame: () => undefined,
    // 3996b: the replay memory and the sealed-receipt peers live in the core's
    // account card (part `sync`); the manager's methods ask it.
    syncAsk: (q: Record<string, unknown>) => queryCard(CoreCard.Account, { sync: q }),
    syncAct: (a: Record<string, unknown>) => actCard(CoreCard.Account, { sync: a }),
    // 5985e: the frame's admission and the receipt's form (`device-sync-receive.ts`).
    frameAdmit,
    receiptPlan,
  };
  const fnOf = (path: string, name: string): Fn => {
    const c = cut(path, name);
    if (!c.node) throw new Error(`device-sync vectors: ${name} is gone from ${path}`);
    return drive(c.text, scope, { strict: true, name: path }).value as Fn;
  };
  scope.drawIv = fnOf(SYNC, 'drawIv');
  /** `startOnce`'s key step: the core derives and holds both; the channel id back. */
  const setKeys = (eudi: string, secret: string) =>
    (scope.syncAct as (a: object) => { channelId: string })({ op: 'keys', eudi, secret });
  const methods: Record<string, Fn> = {};
  for (const m of ['encodeEnvelope', 'sendAck', 'handleIncomingFrame', 'openEnvelope', 'rememberSeen', 'noteSealedPeer']) {
    methods[m] = fnOf(SYNC, m);
  }
  // The mesh's pair room has its own `base64UrlNoPad` (same text, own module).
  const meshScope = { base64UrlNoPad: drive(cut(MESH, 'base64UrlNoPad').text, {}, { strict: true, name: MESH }).value };
  const pairRoomFn = drive(cut(MESH, 'pairRoom').text, meshScope, { strict: true, name: MESH }).value as Fn;
  const pairRoom = (channelId: string, own: string, peer: string, roomPrefix: string) =>
    (pairRoomFn as unknown as (this: object, p: string) => Promise<string>).call({ roomCache: new Map(), ownDeviceId: own, channelId, roomPrefix }, peer);

  /** A stand-in manager: the real methods, its own keys in the core, a mesh that only records. */
  const manager = (own: string, secret: string, eudi: string) => {
    const sent: Array<{ to: string; raw: string }> = [];
    const received: Array<{ event: unknown; from: string }> = [];
    const self: Record<string, unknown> = {
      ...methods,
      hasKey: true, channelId: setKeys(eudi, secret).channelId, ownDeviceId: own,
      seenMemory: null, seenSaveTimer: 'held', sealedPeers: null, inflight: new Set(), lineHeardAt: new Map(), lineWait: new Map(),
      mesh: { sendTo: (to: string, raw: string) => { sent.push({ to, raw }); return true; } },
      handlers: new Set([(event: unknown, from: string) => received.push({ event, from })]),
      noteDecryptFailure: () => undefined, noteDecryptSuccess: () => undefined,
      markInitialSnapshotReceived: () => undefined, dropPrevKey: () => undefined,
    };
    const call = (m: string, ...args: unknown[]) => {
      setKeys(eudi, secret);
      return (methods[m] as unknown as (...a: unknown[]) => unknown).apply(self, args);
    };
    return { self, sent, received, call };
  };
  return { scope, store, outboxRemoved, setKeys, pairRoom, manager };
}

/**
 * Wait until `done` holds (at most two seconds) — or, without `done`, a quiet
 * 50 ms in which nothing more may arrive. (Before 3996e `sendAck` sealed its
 * receipt on WebCrypto without awaiting it; the core seals it at once.)
 */
const settle = async (done?: () => boolean) => {
  for (let i = 0; i < 200 && !done?.(); i++) await new Promise((r) => setTimeout(r, 10));
  if (!done) await new Promise((r) => setTimeout(r, 50));
};

/** The sync key the app derives (WebCrypto keeps it non-extractable) — node's HKDF, cross-checked below. */
const syncKeyHex = (secret: string, salt: string, info: string) => hex(new Uint8Array(hkdfSync('sha256', Buffer.from(secret, 'utf8'), Buffer.from(salt, 'utf8'), Buffer.from(info, 'utf8'), 32)));

async function decryptRaw(keyHex: string, ivB64: string, ctB64: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', Buffer.from(keyHex, 'hex'), 'AES-GCM', false, ['decrypt']);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: Buffer.from(ivB64, 'base64') }, key, Buffer.from(ctB64, 'base64'));
  return new TextDecoder().decode(plain);
}

/** A pre-2943 envelope's sealing: a fresh 12-byte IV, AES-GCM over the bare event's JSON. */
async function sealBare(keyHex: string, event: object): Promise<{ iv: string; ciphertext: string }> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await crypto.subtle.importKey('raw', Buffer.from(keyHex, 'hex'), 'AES-GCM', false, ['encrypt']);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(event)));
  return { iv: Buffer.from(iv).toString('base64'), ciphertext: Buffer.from(new Uint8Array(ct)).toString('base64') };
}

const stable = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]])) : x));

export async function build() {
  const env = installEnv('device-sync');
  try {
    const m = load();
    const material = m.setKeys(EUDI_HASH, ACCOUNT_SECRET);
    const keyHex = syncKeyHex(ACCOUNT_SECRET, HKDF_SALT_KEY, HKDF_INFO_VERSION);
    const prevKeyHex = syncKeyHex(PREV_ACCOUNT_SECRET, HKDF_SALT_KEY, HKDF_INFO_VERSION);

    const phone = m.manager(PHONE, ACCOUNT_SECRET, EUDI_HASH);
    const envelope = async (event: object, ob: string | null, note: string) => {
      const wire = await phone.call('encodeEnvelope', event, ob) as string;
      const w = JSON.parse(wire);
      const plaintext = await decryptRaw(keyHex, w.iv, w.ciphertext);
      return { note, event, eventJson: JSON.stringify(event), ob, wire, plaintext };
    };
    const outbox = await envelope(UPSERT, crypto.randomUUID(), 'Outbox change (broadcast): wire id = ob, `ob` in the clear and in `_bind`.');
    const volatile = await envelope(RESEND, null, 'Live-only change (vol): fresh random id, no `ob`; `_bind.ob` is null.');
    const remove = await envelope(REMOVE, crypto.randomUUID(), 'Outbox removal.');
    const request = await envelope(STATE_REQUEST, null, 'A snapshot request (sendEventTo path): no `ob`.');

    // A sender from before 2943: no `_bind` inside (the old `encryptEvent` of
    // the bare event: a fresh IV, AES-GCM over its JSON text).
    const legacyCt = await sealBare(keyHex, REMOVE);
    const legacyOb = crypto.randomUUID();
    const legacyWire = JSON.stringify({ id: legacyOb, sender: PHONE, iv: legacyCt.iv, ciphertext: legacyCt.ciphertext, ob: legacyOb });

    // The laptop opens the outbox envelope and answers with its sealed receipt.
    const laptop = m.manager(LAPTOP, ACCOUNT_SECRET, EUDI_HASH);
    await laptop.call('handleIncomingFrame', outbox.wire, PHONE);
    await settle(() => laptop.sent.length > 0);
    if (laptop.received.length !== 1 || laptop.sent.length !== 1) throw new Error('device-sync vectors: the laptop did not open and ack the envelope');
    const ackWire = laptop.sent[0].raw;
    const ackParsed = JSON.parse(ackWire);
    const ackPlain = await decryptRaw(keyHex, ackParsed.iv, ackParsed.ciphertext);

    // An envelope sealed with the previous secret (the grace window after a rotation).
    const old = m.manager(PHONE, PREV_ACCOUNT_SECRET, EUDI_HASH);
    const prevWire = await old.call('encodeEnvelope', REMOVE, null) as string;

    return {
      format: 'device-sync',
      sources: [`${SYNC} (deriveSyncMaterial, encryptEvent, decryptEvent, sealAck, openAck, DeviceSyncManager.encodeEnvelope/sendAck/handleIncomingFrame/openEnvelope)`, `${MESH} (pairRoom)`],
      note: 'Functions cut out of the sources and run unchanged (scripts/native-shared/kit/source-reader.mjs). channelId = base64url(HKDF-SHA-256(utf8(eudiHash), salt utf8("aregoland-device-sync-channel"), info utf8("v1"), 32))[0..32]; key = HKDF-SHA-256(utf8(accountSecret), salt utf8("aregoland-device-sync-key"), info utf8("v1"), 32), AES-256-GCM, 12-byte IV, no AAD. Envelope plaintext = utf8(JSON.stringify({...event, _bind:{id, sender, ob}})); wire = JSON.stringify({id, sender, iv(base64), ciphertext(base64 ct‖tag)}) + ob when set. Receipt plaintext = JSON.stringify({_ack:{ob, from, to}}), wire = JSON.stringify({_dsack2:1, sender, iv, ciphertext}).',
      material: {
        eudiHash: EUDI_HASH, accountSecret: ACCOUNT_SECRET, channelId: material.channelId, keyHex,
        prevAccountSecret: PREV_ACCOUNT_SECRET, prevKeyHex,
        keyHexNote: 'keyHex is node HKDF over the same inputs (the app key is non-extractable); every envelope here was decrypted with it.',
      },
      pairRoom: {
        note: 'dsrtc: + base64url(SHA-256(utf8(channelId + "|" + sorted([own, peer]).join("|"))))[0..32] — the same from both sides.',
        own: PHONE, peer: LAPTOP, prefix: 'dsrtc:',
        room: await m.pairRoom(material.channelId, PHONE, LAPTOP, 'dsrtc:'),
        roomFromPeer: await m.pairRoom(material.channelId, LAPTOP, PHONE, 'dsrtc:'),
      },
      sender: PHONE, receiver: LAPTOP,
      envelopes: { outbox, volatile, remove, request },
      legacy: { note: 'Envelope of a pre-2943 sender: no `_bind`. Readable; its receipt is the clear {_dsack, sender}.', event: REMOVE, ob: legacyOb, wire: legacyWire },
      ack: { note: 'The laptop\'s sealed receipt for envelopes.outbox, sent back to the phone.', ob: outbox.ob, from: LAPTOP, to: PHONE, wire: ackWire, plaintext: ackPlain },
      prevKeyEnvelope: { note: 'Sealed under the previous account secret (prevKeyHex): opens only in the grace window, never with keyHex.', event: REMOVE, wire: prevWire },
    };
  } finally {
    env.restore();
  }
}

type Doc = Awaited<ReturnType<typeof build>>;

interface OpenDoc {
  material: { eudiHash: string; accountSecret: string; channelId: string };
  sender: string; receiver: string;
  envelopes: Record<string, { event: unknown; ob: string | null; wire: string }>;
  ack: { ob: string; from: string; to: string; wire: string };
  pairRoom?: { own: string; peer: string; prefix: string; room: string };
}

/** Opens every envelope and the receipt of `doc` with the app's own receive path. */
async function openAll(doc: OpenDoc, label: string, seed: string): Promise<string[]> {
  const bad: string[] = [];
  const env = installEnv(seed);
  try {
    const m = load();
    const material = m.setKeys(doc.material.eudiHash, doc.material.accountSecret);
    if (material.channelId !== doc.material.channelId) bad.push(`${label}: the channel id differs from the app's`);
    if (doc.pairRoom) {
      const room = await m.pairRoom(material.channelId, doc.pairRoom.own, doc.pairRoom.peer, doc.pairRoom.prefix);
      if (room !== doc.pairRoom.room) bad.push(`${label}: the pair room differs from the app's`);
    }
    for (const [name, e] of Object.entries(doc.envelopes)) {
      const r = m.manager(doc.receiver, doc.material.accountSecret, doc.material.eudiHash);
      await r.call('handleIncomingFrame', e.wire, doc.sender);
      await settle(e.ob ? () => r.sent.length > 0 : undefined);
      if (r.received.length !== 1 || stable(r.received[0].event) !== stable(e.event)) bad.push(`${label}: envelope ${name} does not open to its event`);
      const acks = r.sent.map((s) => JSON.parse(s.raw));
      if (e.ob ? !(acks.length === 1 && acks[0]._dsack2 === 1) : acks.length !== 0) bad.push(`${label}: envelope ${name} got the wrong receipt`);
      // Moved to another peer's line it must not open.
      const other = m.manager(doc.receiver, doc.material.accountSecret, doc.material.eudiHash);
      await other.call('handleIncomingFrame', e.wire, 'AL-SOMEONE-ELSE');
      if (other.received.length) bad.push(`${label}: envelope ${name} opens on another peer's line`);
    }
    const s = m.manager(doc.ack.to, doc.material.accountSecret, doc.material.eudiHash);
    m.outboxRemoved.length = 0;
    await s.call('handleIncomingFrame', doc.ack.wire, doc.ack.from);
    if (m.outboxRemoved.length !== 1 || m.outboxRemoved[0] !== doc.ack.ob) bad.push(`${label}: the sealed receipt does not clear its outbox entry`);
  } finally {
    env.restore();
  }
  return bad;
}

export async function check(doc: Doc): Promise<string[]> {
  const bad = await openAll(doc as unknown as OpenDoc, 'device-sync', 'device-sync|check');
  const env = installEnv('device-sync|check-legacy');
  try {
    const m = load();
    const r = m.manager(doc.receiver, doc.material.accountSecret, doc.material.eudiHash);
    await r.call('handleIncomingFrame', doc.legacy.wire, doc.sender);
    await settle(() => r.sent.length > 0);
    if (r.received.length !== 1 || stable(r.received[0].event) !== stable(doc.legacy.event)) bad.push('device-sync: the legacy envelope does not open');
    if (!(r.sent.length === 1 && JSON.parse(r.sent[0].raw)._dsack === doc.legacy.ob)) bad.push('device-sync: the legacy envelope does not get the clear receipt');
    const p = m.manager(doc.receiver, doc.material.accountSecret, doc.material.eudiHash);
    await p.call('handleIncomingFrame', doc.prevKeyEnvelope.wire, doc.sender);
    if (p.received.length) bad.push('device-sync: the previous-key envelope opens with the current key');
  } finally {
    env.restore();
  }
  return bad;
}

/**
 * `device-sync-core.json`, the other way: envelopes and a receipt the native
 * core sealed (`core/examples/device_sync_vectors.rs`), opened here with the
 * app's own receive path.
 */
export const core = {
  async build() {
    return JSON.parse(readFileSync(new URL('../../../native/shared/generated/vectors/device-sync-core.json', import.meta.url), 'utf-8'));
  },
  check: (doc: never) => openAll(doc as OpenDoc, 'device-sync-core', 'device-sync-core|check'),
};
