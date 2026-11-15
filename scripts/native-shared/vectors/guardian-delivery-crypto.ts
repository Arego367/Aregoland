/**
 * Guardian delivery queue vectors, part 2 (cover 4456, piece 4456av): the
 * rules of `guardian-delivery-outbox.ts` that sit beside the crypto and the
 * network (card 2 2.5; 836, 1855, 1859, 2943 D11, 3356b/c, 4133, 4351b),
 * written by the web app's own code before they ran on the core:
 *
 *   * whether a held package is stale — a setting with nothing to check is,
 *     the signer's id picks the key (a carried key only when it certifies
 *     itself for that id, else my own when the package names me), a signature
 *     that no longer holds is; a stale setting is marked for re-delivery, any
 *     other stale package goes;
 *   * an unsigned approval this device sent, signed now under a fresh time;
 *   * the way a package leaves for the child (the profile only over the own
 *     proven line, in the frame the server checks; the rest over the relay);
 *   * the profile's package;
 *   * the child's receipt and who gets it (the delivering sister device too,
 *     when it is one of my guardians');
 *   * which held packages a new seal key replaces, and which refused ones
 *     „Erneut senden" starts again.
 *
 * After every step: the answer or the error, and what went out. Built in a
 * process of its own (`isolated.ts`). The committed file is the web app's
 * behaviour from before the switch (`core/tests/vectors_guardian_delivery_crypto.rs`).
 */
import { installEnv } from './env';

type Step = Record<string, unknown> & { op: string };

let now = Date.UTC(2026, 10, 15, 9, 0, 0);
/** The clock as it will stand when a step runs (steps are defined first, then run). */
let stepNow = now;
function installClock(): () => void {
  const RealDate = Date;
  class ClockDate extends RealDate {
    constructor(...a: unknown[]) {
      if (a.length === 0) super(now);
      else super(...(a as [number]));
    }
    static now() { return now; }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  return () => { (globalThis as { Date: DateConstructor }).Date = RealDate; };
}

/** The relay's lines: the first text each line sends, with the line's address. */
const relayed: Array<{ url: string; frame: unknown }> = [];
/** The own proven line (`window.__aregolandWs`). */
const own: unknown[] = [];
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); };
function installSocket(): () => void {
  const g = globalThis as Record<string, unknown>;
  const had = g.WebSocket;
  class FakeSocket {
    static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3;
    readyState = 1;
    private sent = false;
    onopen: (() => void) | null = null;
    onclose: (() => void) | null = null;
    onerror: (() => void) | null = null;
    onmessage: (() => void) | null = null;
    constructor(private readonly url: string) {
      setTimeout(() => this.onopen?.(), 0);
    }
    addEventListener() {}
    removeEventListener() {}
    send(text: string) {
      const frame = JSON.parse(text) as { type?: string };
      if (this.sent || frame.type === 'join') return;
      this.sent = true;
      relayed.push({ url: String(this.url), frame });
    }
    close() { this.readyState = 3; }
  }
  g.WebSocket = FakeSocket;
  const hadLocation = Object.getOwnPropertyDescriptor(g, 'location');
  Object.defineProperty(g, 'location', { configurable: true, writable: true, value: { origin: 'https://app.aregoland.eu', protocol: 'https:', host: 'app.aregoland.eu', hostname: 'app.aregoland.eu', href: 'https://app.aregoland.eu/' } });
  return () => {
    g.WebSocket = had;
    if (hadLocation) Object.defineProperty(g, 'location', hadLocation); else delete g.location;
  };
}

export async function build() {
  const env = installEnv('guardian-delivery-crypto-vectors-4456av');
  const restoreClock = installClock();
  const restoreSocket = installSocket();
  try {
    const C = await import('../../../src/app/auth/crypto');
    const ID = await import('../../../src/app/auth/identity');
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const O = await import('../../../src/app/lib/guardian-delivery-outbox');
    localStorage.clear();
    const OUTBOX = 'aregoland_pending_guardian_deliveries';
    const make = async (name: string) => {
      const pair = await C.generateIdentityKeyPair();
      const deviceId = await C.deriveDeviceId(pair.publicKey);
      const { publicKeyJwk, privateKeyJwk } = await C.exportKeyPairAsJWK(pair);
      return { deviceId, displayName: name, publicKeyJwk, privateKeyJwk, keyType: 'jwk', createdAt: '2026-01-01T00:00:00.000Z' };
    };
    const me = await make('Mama');
    const sister = await make('Mama Tablet');
    const child = await make('Kind');
    const stranger = await make('Fremd');
    const K = child.deviceId;
    const sign = (who: typeof me, data: string) => C.signData(ID.getSigningKey(who as never), data);

    const steps: Array<{ step: Step; run: () => Promise<unknown> }> = [];
    const st = (step: Step, run: () => unknown) => steps.push({ step, run: async () => run() });
    const raw = (key: string, value: string | null) => st({ op: 'raw', key, value }, () => { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); });
    /** Who this device is — `key` is the public key the core is handed. */
    const ident = (label: string, who: Record<string, unknown> | null) => st({ op: 'me', label, id: who ? (who.deviceId ?? null) : null, key: who && who.publicKeyJwk ? JSON.stringify(who.publicKeyJwk) : null }, () => {
      if (who === null) localStorage.removeItem('aregoland_identity'); else localStorage.setItem('aregoland_identity', JSON.stringify(who));
    });
    const outbox = () => localStorage.getItem(OUTBOX);

    // ── Stale ──
    ident('the guardian', me);
    const signed = async (msg: Record<string, unknown>, by: typeof me, child = K) => ({ ...msg, signature: await sign(by, O.deliverySignedData(child, msg) as string) });
    const setting = (extra: Record<string, unknown> = {}) => ({ type: 'child_settings_update', guardian_id: me.deviceId, child_id: K, kategorie: 'fsk', aktion: 'update', fsk_level: 6, payload_encrypted: 'cipher', timestamp: '2026-11-15T08:00:00.000Z', ...extra });
    const contact = (extra: Record<string, unknown> = {}) => ({ type: 'child_contact_approved', parent_id: me.deviceId, child_id: K, contact_device_id: 'C1', display_name_encrypted: 'D', request_id: 'R1', timestamp: '2026-11-15T08:00:00.000Z', ...extra });
    const stale = (label: string, msg: Record<string, unknown>, childId = K) =>
      st({ op: 'stale', label, child: childId, message: JSON.stringify(msg) }, () => O.deliveryStaleness({ childId, key: 'k', message: msg, createdAt: 1 } as never));
    const good = await signed(setting(), me);
    stale('a setting I signed', good);
    stale('a setting I signed, changed since', { ...good, payload_encrypted: 'other' });
    stale('a setting with no signature', setting());
    stale('a setting with no time', { ...good, timestamp: '' });
    stale('a setting with no signer', { ...good, guardian_id: undefined });
    stale('a setting signed as parent', await signed(setting({ guardian_id: undefined, parent_id: me.deviceId }), me));
    stale('a setting for another child id', good, 'K-other');
    stale('a profile (no signature kind)', { type: 'child_profile_sync', encrypted_profile: 'x' });
    stale('an unknown kind', { type: 'whatever', signature: 'x' });
    const yes = await signed(contact(), me);
    stale('a yes I signed', yes);
    stale('a yes I signed, changed since', { ...yes, contact_device_id: 'C2' });
    stale('a yes without signature', contact());
    stale('a yes with an empty signature', { ...contact(), signature: '' });
    stale('a yes with a signature that is no base64', { ...contact(), signature: '!!!' });
    stale('a yes with a broken WA1 signature', { ...contact(), signature: 'WA1:xyz' });
    stale('a yes with a signature that is a number', { ...contact(), signature: 5 });
    const sis = await signed(contact({ parent_id: sister.deviceId, parent_public_key_jwk: sister.publicKeyJwk }), sister);
    stale('a sister yes with her key', sis);
    stale('a sister yes with her key, changed since', { ...sis, contact_device_id: 'C9' });
    stale('a sister yes, an unsigned field changed', { ...sis, request_id: 'R2' });
    stale('a sister yes without a key', { ...sis, parent_public_key_jwk: undefined });
    stale('a sister yes with a stranger key', { ...sis, parent_public_key_jwk: stranger.publicKeyJwk });
    stale('a sister yes with a key that is text', { ...sis, parent_public_key_jwk: 'key' });
    stale('a sister yes with a key list', { ...sis, parent_public_key_jwk: [sister.publicKeyJwk] });
    stale('a sister yes with a private key', { ...sis, parent_public_key_jwk: sister.privateKeyJwk });
    stale('a sister yes with an unextractable key', { ...sis, parent_public_key_jwk: { ...sister.publicKeyJwk, ext: false } });
    stale('my yes carrying a stranger key', { ...yes, parent_public_key_jwk: stranger.publicKeyJwk });
    stale('my yes carrying my key', { ...yes, parent_public_key_jwk: me.publicKeyJwk });
    stale('a stranger yes with his key, tampered', { ...(await signed(contact({ parent_id: stranger.deviceId, parent_public_key_jwk: stranger.publicKeyJwk }), stranger)), contact_device_id: 'X' });
    stale('a yes with no signer', { ...yes, parent_id: undefined });
    stale('a yes whose signer is a number', { ...yes, parent_id: 5 });
    stale('a yes with parent before guardian', { ...yes, guardian_id: sister.deviceId });
    const join = await signed({ type: 'child_space_join_approved', parent_id: me.deviceId, space_id: 'S1', gruender_id: 'G', sealed: 'SE', space_name_encrypted: 'N', timestamp: 'T' }, me);
    stale('a house join yes', join);
    stale('a house join yes, changed since', { ...join, space_id: 'S2' });
    const gjoin = await signed({ type: 'child_group_join_approved', parent_id: me.deviceId, group_id: 'G1', invite_digest: 'ID', timestamp: 'T' }, me);
    stale('a group join yes', gjoin);
    const gcreate = await signed({ type: 'child_group_create_approved', parent_id: me.deviceId, request_id: 'R', roster_digest: 'RD', timestamp: 'T' }, me);
    stale('a group create yes', gcreate);
    stale('a group create yes, changed since', { ...gcreate, roster_digest: 'X' });
    stale('a group create yes, another wish', { ...gcreate, request_id: 'R9' });
    ident('no identity', null);
    stale('my yes without an identity', yes);
    stale('a sister yes with her key, no identity', sis);
    stale('a setting with no signature, no identity', setting());
    ident('the guardian without a public key', { ...me, publicKeyJwk: undefined });
    stale('my yes without my public key', yes);
    ident('the sister device', sister);
    stale('my yes seen from the sister', yes);
    stale('her yes seen from her, without the key', { ...sis, parent_public_key_jwk: undefined });
    ident('the guardian', me);

    // ── Re-signed when unsigned ──
    const item = (message: Record<string, unknown>, childId = K) => ({ childId, key: 'contact:C1', message, createdAt: 5, refusedAt: 6 });
    const resign = (label: string, i: ReturnType<typeof item>) =>
      st({ op: 'resign', label, child: i.childId, message: JSON.stringify(i.message), timestamp: new Date(stepNow).toISOString() }, () => O.resignedIfUnsigned(JSON.parse(JSON.stringify(i)) as never)); // held items come from storage, as JSON
    resign('signed already', item(yes));
    resign('unsigned, mine', item(contact()));
    resign('unsigned, no signer named', item(contact({ parent_id: undefined })));
    resign('unsigned, an empty signer', item(contact({ parent_id: '' })));
    resign('unsigned, a sister signer', item(contact({ parent_id: sister.deviceId })));
    resign('unsigned, a signer that is a number', item(contact({ parent_id: 7 })));
    resign('unsigned, an old key carried', item(contact({ parent_public_key_jwk: stranger.publicKeyJwk, timestamp: 'old' })));
    resign('unsigned, no time', item(contact({ timestamp: undefined })));
    resign('signature without time', item({ ...contact({ timestamp: '' }), signature: 'x' }));
    resign('signed by guardian id', item({ ...contact({ parent_id: undefined, guardian_id: me.deviceId }), signature: 'x' }));
    resign('unsigned house join', item({ type: 'child_space_join_approved', space_id: 'S', parent_id: me.deviceId }));
    resign('unsigned group create', item({ type: 'child_group_create_approved', request_id: 'R', roster_digest: 'RD' }));
    resign('unsigned setting', item(setting({ guardian_id: undefined })));
    resign('a kind without signature', item({ type: 'child_profile_sync', encrypted_profile: 'x' }));
    resign('an unknown kind', item({ type: 'nope', parent_id: me.deviceId }));
    resign('another child', item(contact(), 'K-other'));
    stepNow += 61_000;
    st({ op: 'clock', ms: 61_000 }, () => { now += 61_000; });
    resign('unsigned, mine, a minute later', item(contact()));
    ident('no identity', null);
    resign('unsigned, no identity', item(contact()));
    ident('the guardian without a public key', { ...me, publicKeyJwk: undefined });
    resign('unsigned, no public key', item(contact({ parent_public_key_jwk: stranger.publicKeyJwk })));
    ident('the guardian', me);

    // ── The way out ──
    const w = window as unknown as { __aregolandWs?: unknown };
    const line = (label: string, state: number | null) => st({ op: 'line', label, open: state === 1 }, () => {
      w.__aregolandWs = state === null ? null : { readyState: state, send: (t: string) => own.push(JSON.parse(t)) };
    });
    const way = (label: string, childId: string, msg: Record<string, unknown>) =>
      st({ op: 'way', label, child: childId, message: JSON.stringify(msg) }, async () => {
        relayed.length = 0; own.length = 0;
        O.deliverToChild(childId, msg);
        await settle();
        return { own: [...own], relayed: relayed.map((r) => r.frame), to: relayed.map((r) => r.url) };
      });
    const viaServer = (label: string, childId: string, msg: Record<string, unknown>) =>
      st({ op: 'viaServer', label, child: childId, message: JSON.stringify(msg) }, () => {
        own.length = 0;
        const sent = O.sendChildProfileSyncViaServer(childId, msg);
        return { sent, own: [...own] };
      });
    const profile = { type: 'child_profile_sync', child_id: K, from: me.deviceId, encrypted_profile: 'CIPHER', timestamp: 'T', delivery_at: '1794500000000' };
    line('an open own line', 1);
    way('the profile', K, profile);
    way('the profile, no stamp', K, { ...profile, delivery_at: undefined });
    way('the profile, a stamp that is a number', K, { ...profile, delivery_at: 5 });
    way('the profile, an empty stamp', K, { ...profile, delivery_at: '' });
    way('the profile, no cipher', K, { ...profile, encrypted_profile: undefined });
    way('the profile, an empty cipher', K, { ...profile, encrypted_profile: '' });
    way('the profile, a cipher that is an object', K, { ...profile, encrypted_profile: { a: 1 } });
    way('the profile, no child', '', profile);
    way('a yes', K, yes);
    way('a yes, no child', '', yes);
    way('a kind that is no text', K, { type: 5 });
    viaServer('the profile', K, profile);
    viaServer('anything with a cipher', K, { encrypted_profile: 'C2', delivery_at: '9' });
    viaServer('the child as a number key', '12', profile);
    line('a closed own line', 3);
    way('the profile, closed line', K, profile);
    viaServer('the profile, closed line', K, profile);
    line('no own line', null);
    way('the profile, no line', K, profile);
    way('a yes, no line', K, yes);
    line('an open own line', 1);

    // ── The profile's package ──
    const profileDelivery = (label: string, args: { childId: string; from: string; encryptedProfile: string; updatedAt: string; report?: boolean }) =>
      st({ op: 'profileDelivery', label, args: JSON.stringify(args) }, async () => {
        localStorage.removeItem(OUTBOX);
        relayed.length = 0; own.length = 0;
        const held = O.sendChildProfileDelivery(args);
        await settle();
        return { held, outbox: outbox(), own: [...own] };
      });
    profileDelivery('a saved profile', { childId: K, from: me.deviceId, encryptedProfile: 'P1', updatedAt: '2026-11-15T08:00:00.000Z' });
    profileDelivery('a report profile', { childId: K, from: me.deviceId, encryptedProfile: 'P2', updatedAt: 'T2', report: true });
    profileDelivery('not a report', { childId: K, from: me.deviceId, encryptedProfile: 'P3', updatedAt: 'T3', report: false });
    profileDelivery('an empty cipher', { childId: K, from: me.deviceId, encryptedProfile: '', updatedAt: 'T4' });
    profileDelivery('no child', { childId: '', from: me.deviceId, encryptedProfile: 'P5', updatedAt: 'T5' });
    raw(OUTBOX, null);

    // ── The child's receipt ──
    ident('the child', { ...child, is_child: true, guardians: [me.deviceId, sister.deviceId], guardian_confirmed: true });
    const ack = (label: string, guardianId: string, key: string, deliveryAt?: unknown, via?: unknown, who: Record<string, unknown> = child) =>
      st({ op: 'ack', label, guardian: guardianId, key, ...(deliveryAt === undefined ? {} : { deliveryAt }), ...(via === undefined ? {} : { via }), identity: JSON.stringify({ deviceId: who.deviceId ?? null, publicKeyJwk: who.publicKeyJwk ?? null }), timestamp: new Date(stepNow).toISOString() }, async () => {
        relayed.length = 0;
        await O.sendGuardianDeliveryAck(who as never, guardianId, key, deliveryAt, via);
        await settle();
        return { relayed: relayed.map((r) => r.frame), to: relayed.map((r) => r.url) };
      });
    ack('a stamped package', me.deviceId, 'setting:fsk', '1794500000000');
    ack('no stamp', me.deviceId, 'setting:fsk');
    ack('a broken stamp', me.deviceId, 'setting:fsk', 'x12');
    ack('a stamp that is a number', me.deviceId, 'setting:fsk', 1794500000000);
    ack('a stamp too long', me.deviceId, 'setting:fsk', '12345678901234567');
    ack('via my sister', me.deviceId, 'contact:C1', '5', sister.deviceId);
    ack('via the same device', me.deviceId, 'contact:C1', '5', me.deviceId);
    ack('via a stranger', me.deviceId, 'contact:C1', '5', stranger.deviceId);
    ack('via a number', me.deviceId, 'contact:C1', '5', 5);
    ack('via empty', me.deviceId, 'contact:C1', '5', '');
    ack('to the sister, via me', sister.deviceId, 'contact:C1', '5', me.deviceId);
    ack('no guardian', '', 'contact:C1', '5', sister.deviceId);
    ack('no key', me.deviceId, '', '5');
    ack('no identity id', me.deviceId, 'contact:C1', '5', undefined, { ...child, deviceId: '' });
    ack('no public key', me.deviceId, 'contact:C1', '5', undefined, { ...child, publicKeyJwk: undefined });
    ack('no private key', me.deviceId, 'contact:C1', '5', undefined, { ...child, privateKeyJwk: undefined });
    ident('the guardian', me);

    // ── A new seal key: what is replaced ──
    const CHILDREN = 'aregoland_linked_children';
    const MARKS = 'aregoland_child_resend_pending';
    const reseal = (label: string, list: unknown[], mine: boolean, childId = K) =>
      st({ op: 'reseal', label, child: childId, mine, outbox: JSON.stringify(list) }, async () => {
        localStorage.setItem(OUTBOX, JSON.stringify(list));
        if (mine) localStorage.setItem(CHILDREN, JSON.stringify([{ childId, displayName: 'Kind' }])); else localStorage.removeItem(CHILDREN);
        localStorage.removeItem(MARKS);
        relayed.length = 0; own.length = 0;
        const n = await O.resealHeldDeliveries(childId);
        await settle();
        return { n, outbox: outbox() };
      });
    const held = (key: string, message: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({ childId: K, key, message, createdAt: 100, ...extra });
    reseal('nothing sealed', [held('contact:C1', contact())], true);
    reseal('a sealed setting', [held('setting:fsk', setting()), held('contact:C1', contact())], true);
    reseal('two sealed settings and the profile', [held('setting:fsk', setting()), held('setting:links', setting({ kategorie: 'links' }), { createdAt: 101 }), held('childprofile:' + K, { type: 'child_profile_sync', encrypted_profile: 'P' })], true);
    reseal('only the profile', [held('childprofile:' + K, { type: 'child_profile_sync', encrypted_profile: 'P' })], true);
    reseal('a setting without a payload', [held('setting:fsk', setting({ payload_encrypted: undefined }))], true);
    reseal('a setting with a payload that is no text', [held('setting:fsk', setting({ payload_encrypted: 5 }))], true);
    reseal('a refused sealed setting', [held('setting:fsk', setting(), { refusedAt: 200 })], true);
    reseal('a profile-shaped setting', [held('setting:fsk', { type: 'child_settings_update', encrypted_profile: 'P' })], true);
    reseal('a sealed yes', [held('contact:C1', contact({ payload_encrypted: 'x' }))], true);
    reseal('for another child', [held('setting:fsk', setting(), { childId: 'K-other' })], true);
    reseal('not my child', [held('setting:fsk', setting())], false);
    reseal('no child', [held('setting:fsk', setting())], true, '');
    raw(OUTBOX, null);
    raw(MARKS, null);

    // ── „Erneut senden": which refused packages start again ──
    const resend = (label: string, list: unknown[], ids: string[], key: string) =>
      st({ op: 'resend', label, ids, key, outbox: JSON.stringify(list) }, async () => {
        localStorage.setItem(OUTBOX, JSON.stringify(list));
        localStorage.setItem(CHILDREN, JSON.stringify([{ childId: K, displayName: 'Kind' }, { childId: 'K2', displayName: 'Kind 2' }]));
        localStorage.removeItem(MARKS);
        relayed.length = 0; own.length = 0;
        const n = await O.resendRefusedGuardianDelivery(ids, key);
        await settle();
        return { n, outbox: outbox(), relayed: relayed.map((r) => r.frame), to: relayed.map((r) => r.url) };
      });
    resend('a refused yes', [held('contact:C1', yes, { refusedAt: 150 })], [K], 'contact:C1');
    resend('a refused unsigned yes', [held('contact:C1', contact(), { refusedAt: 150 })], [K], 'contact:C1');
    resend('a yes still trying', [held('contact:C1', yes)], [K], 'contact:C1');
    resend('a yes refused at 0', [held('contact:C1', yes, { refusedAt: 0 })], [K], 'contact:C1');
    resend('two devices, one asked', [held('contact:C1', yes, { refusedAt: 150 }), held('contact:C1', yes, { childId: 'K2', refusedAt: 150 })], [K], 'contact:C1');
    resend('two devices, both asked', [held('contact:C1', yes, { refusedAt: 150 }), held('contact:C1', yes, { childId: 'K2', refusedAt: 150 })], [K, 'K2'], 'contact:C1');
    resend('another key', [held('contact:C2', yes, { refusedAt: 150 })], [K], 'contact:C1');
    resend('a refused setting', [held('setting:fsk', setting(), { refusedAt: 150 }), held('setting:links', setting(), { refusedAt: 150 })], [K], 'setting:fsk');
    resend('a refused profile', [held('childprofile:' + K, { type: 'child_profile_sync', encrypted_profile: 'P' }, { refusedAt: 150 })], [K], 'childprofile:' + K);
    resend('nothing asked', [held('contact:C1', yes, { refusedAt: 150 })], [], 'contact:C1');
    raw(OUTBOX, null);
    raw(CHILDREN, null);
    raw(MARKS, null);

    const out: unknown[] = [];
    for (const { step, run } of steps) {
      let ret: unknown = null;
      let error: string | null = null;
      try { ret = (await run()) ?? null; } catch (e) { error = `threw ${(e as Error)?.name ?? 'Error'}`; }
      out.push({ ...step, error, ret: ret === null ? null : JSON.parse(JSON.stringify(ret)) });
    }
    localStorage.clear();
    return { about: 'the delivery queue rules beside the crypto and the network (cover 4456, 4456av)', guardian: me.deviceId, sister: sister.deviceId, steps: out };
  } finally {
    restoreSocket();
    restoreClock();
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ op: string; ret: unknown }>;
  for (const want of ['drop', 'resend', null]) if (!steps.some((s) => s.op === 'stale' && s.ret === want)) problems.push(`guardian-delivery-crypto: no package judged ${want}`);
  if (!steps.some((s) => s.op === 'ack' && ((s.ret as { relayed?: unknown[] })?.relayed?.length ?? 0) === 2)) problems.push('guardian-delivery-crypto: no receipt reached the sister');
  if (!steps.some((s) => s.op === 'way' && ((s.ret as { own?: unknown[] })?.own?.length ?? 0) === 1)) problems.push('guardian-delivery-crypto: the profile never went over the own line');
  return problems;
}
