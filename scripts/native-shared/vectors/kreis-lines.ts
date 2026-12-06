/**
 * The lines of the row above the group list (4393, 4454bl, card 0 part
 * `delivery`): written by the web's own `sending-read.ts` —
 *
 *   * what one waiting entry is (`circleSendingWhat`) for every queue: its
 *     title field, whitespace folded, the 40-unit cut, a moment's day, an
 *     attachment's pinboard entry, the bare words without a title;
 *   * the lines of one group (`readCircleGroupLines`) over real stores on a
 *     set clock: three persons (one with two devices), their contact names
 *     (one with spaces, one an AL-ID, one empty), the group's member list,
 *     pinboard entries into the group — which Sendungen stand, whom (a person
 *     counts once all its entries ended), which first name.
 *
 * The words are a stand-in that writes the key and its values. Each step
 * records the answer and what the stores hand the reader (the group's
 * entries, the known names, the members, which devices are one person, a
 * device with itself too). Since 4454bl the rules are the core's; the
 * committed file is the web's behaviour from before
 * (`core/tests/vectors_kreis_lines.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

const STAMP = '2026-10-21T12:00:00.000Z';
const T0 = FIXED_NOW;
const H = 60 * 60_000;
const D = 24 * H;
const t = (k: string, v?: Record<string, string | number>) => `${k}${v ? JSON.stringify(v) : ''}`;

const WHAT: Array<[string, Record<string, unknown>]> = [
  ['moment', { kind: 'post', momentId: 'm-1', moment: { createdAt: '2026-11-05T12:00:00.000Z' } }],
  ['moment', { kind: 'react', momentId: 'm-2' }], ['moment', { kind: 'comment', momentId: 'm-x' }], ['moment', { moment: { createdAt: 'kaputt' }, momentId: 'm-2' }],
  ['pinboard', { text: '  Grillen\n am   See  ' }], ['pinboard', { text: '   ', link: 'https://x.test/a' }], ['pinboard', { text: 5 }],
  ['pinboard', { text: 'x'.repeat(40) }], ['pinboard', { text: 'x'.repeat(41) }], ['pinboard', { text: 'Ein Satz der genau an dieser Stelle '.padEnd(41, 'y') }],
  ['pinboard', { text: 'abcdefghij abcdefghij abcdefghij abcdefg hij' }], ['pinboard', { text: '\u00a0\u2028Feld\ufeff' }],
  ['attachment', { attachmentId: 'a-1' }], ['attachment', { attachmentId: 'a-x' }], ['attachment', {}],
  ['bring', { title: 'Salat' }], ['bring', {}], ['food', { title: 'Kuchen' }], ['meal', { meals: [{ name: 'Pizza' }, { name: 'Pasta' }] }], ['meal', { meals: 'x' }],
  ['poll', { question: 'Grillen?' }], ['timetable', { title: 'x' }], ['cost', { item: { note: 'Pizza', title: 'Essen' } }], ['cost', { item: { title: 'Essen' } }], ['cost', { item: 'x' }],
  ['budget', {}], ['areas', {}], ['timeline', {}],
];

export async function build() {
  const env = installEnv('kreis-lines-vectors-4454');
  const g = globalThis as Record<string, any>;
  let clock = T0;
  const realNow = Date.now;
  try {
    const win = (g.window ??= g) as Record<string, any>;
    const listeners = new Map<string, Set<(e: Event) => void>>();
    win.addEventListener ??= (t: string, fn: (e: Event) => void) => { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t)!.add(fn); };
    win.removeEventListener ??= (t: string, fn: (e: Event) => void) => { listeners.get(t)?.delete(fn); };
    win.dispatchEvent ??= (e: Event) => { for (const fn of listeners.get(e.type) ?? []) fn(e); return true; };
    await (await import('../../../src/app/lib/core/app-core')).whenCards();
    const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import('../../../src/app/auth/crypto');
    const { ensureAccountKeyCert } = await import('../../../src/app/lib/account-key-cert');
    const { buildMyDeviceRosterMessage, handleIncomingDeviceRoster } = await import('../../../src/app/lib/device-roster-share');
    const _sl = await import('../../../src/app/lib/sending-ledger');
    const dq = await import('../../../src/app/lib/delivery-queue');
    const dt = await import('../../../src/app/lib/delivery-targets');
    const crq = await import('../../../src/app/lib/circle-receipt-queues');
    const pin = await import('../../../src/app/lib/pinboard');
    const _chats = await import('../../../src/app/lib/chats');
    const gm = await import('../../../src/app/lib/menschen-group-members');
    const helpers = await import('../../../src/app/lib/app-helpers');
    const _dp = await import('../../../src/app/lib/delivery-pipeline');

    const newDevice = async () => {
      const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(await generateIdentityKeyPair());
      return { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk };
    };
    const asDevice = (d: { deviceId: string; publicKeyJwk: unknown; privateKeyJwk: unknown }, extra: Record<string, unknown> = {}) =>
      localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: d.deviceId, publicKeyJwk: d.publicKeyJwk, privateKeyJwk: d.privateKeyJwk, keyType: 'jwk', createdAt: STAMP, ...extra }));
    const buildPerson = async (count: number) => {
      const devices = [];
      for (let i = 0; i < count; i++) devices.push(await newDevice());
      const acct = await exportKeyPairAsJWK(await generateIdentityKeyPair());
      localStorage.setItem('aregoland_account_key', JSON.stringify({ publicKeyJwk: acct.publicKeyJwk, privateKeyJwk: acct.privateKeyJwk, createdAt: STAMP }));
      const certs: Record<string, unknown> = {};
      for (const d of [...devices.slice(1), devices[0]]) {
        asDevice(d);
        localStorage.removeItem('aregoland_account_key_cert');
        certs[d.deviceId] = await ensureAccountKeyCert({ allowTouch: false });
      }
      asDevice(devices[0], { isMainDevice: true });
      const roster: Record<string, unknown> = {};
      devices.forEach((d, i) => { roster[d.deviceId] = { deviceId: d.deviceId, publicKeyJwk: d.publicKeyJwk, isMain: i === 0, updatedAt: STAMP, accountKeyCert: certs[d.deviceId] }; });
      localStorage.setItem('aregoland_account_devices', JSON.stringify(roster));
      localStorage.setItem('aregoland_account_devices_share_at', STAMP);
      localStorage.removeItem('aregoland_account_devices_share_sig');
      return { devices: devices.map((d) => d.deviceId), msg: await buildMyDeviceRosterMessage() };
    };

    localStorage.clear();
    const anna = await buildPerson(2);
    localStorage.clear();
    const ben = (await newDevice()).deviceId;
    const carl = (await newDevice()).deviceId;
    const me = await newDevice();
    asDevice(me, { displayName: 'Ich' });
    localStorage.setItem('aregoland_contacts', JSON.stringify([[anna.devices[0], '  Anna   Beispiel '], [ben, 'AL-BEN-1'], [carl, '']].map(([id, n]) => ({ deviceId: id, displayName: n, addedAt: STAMP }))));
    await handleIncomingDeviceRoster(anna.devices[0], anna.msg as never);
    const [A1, A2] = anna.devices;
    const ME = me.deviceId;
    const ids = { A1, A2, B: ben, C: carl, ME };
    const name = (id: string) => Object.entries(ids).find(([, v]) => v === id)?.[0] ?? id;
    Date.now = () => clock;

    const sr = await import('../../../src/app/lib/sending-read');
    const steps: unknown[] = [];
    // ── what one entry is ─────────────────────────────────────────────────
    const days: Record<string, string> = { 'm-2': '03.11.' };
    const boards: Record<string, string> = { 'a-1': 'Foto vom See' };
    const look = { momentDay: (id: string) => days[id] ?? null, pinboardOfAttachment: (_g: string | null, id: string) => boards[id] ?? null };
    for (const [queue, item] of WHAT) steps.push({ do: 'what', queue, item: JSON.stringify(item), days, boards, ret: sr.circleSendingWhat(queue as never, item, look, t, 'g1') });

    // ── the lines of a group ──────────────────────────────────────────────
    const G = 'g-lines';
    gm.saveGroupMembers(G, [
      { deviceId: A2, displayName: 'Anna-Lena Zweit' }, { deviceId: ben, displayName: 'Benjamin Blau' }, { deviceId: carl, displayName: 'AL-CARL-9' },
    ] as never);
    const entry = (id: string, text: string) => ({ id, groupId: G, authorDeviceId: ME, authorName: { name: 'Ich' }, text, order: 0, createdAt: STAMP, updatedAt: STAMP });
    for (const d of [A1, A2, ben, carl]) pin.addPinboardPending(dq.roomOfTarget(d), entry('p1', 'Grillfest am Samstag') as never, `ack-p1-${d.slice(0, 4)}`);
    pin.addPinboardPending(dq.roomOfTarget(carl), entry('p2', '   ') as never, 'ack-p2');
    pin.addPinboardPending(dq.roomOfTarget(ben), entry('p3', 'Nur Ben') as never, 'ack-p3');
    const all = [A1, A2, ben, carl, ME];
    const sameAll = () => { const i = dt.buildDeliveryIndex(); const out: string[][] = []; for (const a of all) for (const b of all) if (i.sameAccount(a, b)) out.push([name(a), name(b)]); return out; };
    const rename = (v: unknown): unknown => {
      if (typeof v === 'string') return Object.values(ids).includes(v) ? name(v) : v;
      if (Array.isArray(v)) return v.map(rename);
      if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [rename(k) as string, rename(x)]));
      return v;
    };
    const lines = (label: string) => {
      const items = crq.readCirclePendingItems().filter((e) => e.groupId === G);
      const known = Object.fromEntries(all.map((d) => [d, helpers.resolveKnownSenderName(d)]));
      steps.push({
        do: 'lines', label, now: clock - T0,
        inputs: rename({ entries: items.map((e) => ({ key: e.key, target: e.target, triesUntil: e.triesUntil ?? null, queue: e.queue, item: JSON.stringify(e.item) })), known, members: gm.loadGroupMembers(G) }),
        same: sameAll(),
        ret: rename(sr.readCircleGroupLines(G, t, clock)),
      });
    };
    lines('everything still tries');
    clock = T0 + 8 * D;
    lines('every deadline past');
    crq.removeCirclePendingByAckIds(dq.roomOfTarget(A1), [`ack-p1-${A1.slice(0, 4)}`]);
    lines('one of Anna\'s devices answered');
    crq.removeCirclePendingByAckIds(dq.roomOfTarget(A2), [`ack-p1-${A2.slice(0, 4)}`]);
    lines('Anna answered on both');
    steps.push({ do: 'lines', label: 'no group', now: clock - T0, inputs: { entries: [], known: {}, members: [] }, same: [], ret: sr.readCircleGroupLines('', t, clock) });
    return { about: 'the lines of the row above the group list (4454bl, card 0 part `delivery`)', ids: Object.keys(ids), steps };
  } finally {
    Date.now = realNow;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  const steps = doc.steps as Array<{ do: string; ret: unknown }>;
  if (!steps.some((s) => s.do === 'lines' && Array.isArray(s.ret) && s.ret.length > 0)) bad.push('kreis-lines: no line ever stood');
  return bad;
}
