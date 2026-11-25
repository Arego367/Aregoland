/**
 * The live line's sender gate (4931d; `src/app/lib/p2p-manager.ts`,
 * `handleFrame` and `coMemberFramePasses`, 1146b/301/2943dl/2950e/3404g/
 * 3509ao/4113j/4136/4713e/4936o): who sends on a pair room (blocked, a
 * stranger when strangers are blocked, a co-member of a vouched group or of
 * a Haus, anybody else passing; a lookup that throws lets it pass) and what
 * of an opened frame goes on (a stranger's call frame to the call gate, its
 * other frames acknowledged and dropped; of a co-member only group traffic,
 * its receipts and asks, the Termin frames, the group areas' and the Haus
 * packets), for every envelope type the line knows.
 *
 * `handleFrame` runs on the real manager's prototype with the frame already
 * opened; the four lookups are played at the core's door (`blocked`,
 * the unknown gate, the vouched roster, the Haus) and recorded as `facts`.
 * Each step records where the frame went (`out`: on, acknowledged and
 * dropped, or dropped). Replayed by the core
 * in `core/tests/vectors_rx_gate.rs`; written from HEAD's web file and
 * through the adapter over the core, the same.
 */
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
const ME = 'a1a1a1a1a1a1a1a1a1a1a1a1';
const P = 'c1c1c1c1c1c1c1c1c1c1c1c1';

const TYPES = [
  'msg', 'group_msg', 'call', 'group_call_ring', 'group_call_key', 'id', 'msg_ack', 'pkt_ack', 'delivery_have_request', 'delivery_have',
  'calendar_invite', 'calendar_invite_cancel', 'calendar_rsvp', 'calendar_proposal', 'group_areas', 'pinboard_post', 'bring_list_post',
  'attachment_start', 'attachment_chunk', 'poll_post', 'cost_item', 'budget_item', 'timetable_plan', 'food_offer_post',
  'meal_suggestion_post', 'shopping_list_post', 'absence_relay', 'booking_relay', 'room_task_upsert', 'room_task_remove',
  'room_task_comment', 'group_event', 'group_file_start', 'file_start', 'device_roster', 'Msg_ack', '', 5, null,
];

export async function build() {
  const env = installEnv('rx-gate-4931d');
  const g = globalThis as Record<string, unknown>;
  const realDispatch = g.dispatchEvent;
  g.dispatchEvent = () => true;
  if (!g.CustomEvent) g.CustomEvent = class { type: string; detail: unknown; constructor(t: string, i?: { detail?: unknown }) { this.type = t; this.detail = i?.detail; } };
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: ME, displayName: 'Ich', publicKeyJwk: { kty: 'EC' }, keyType: 'jwk', createdAt: '2026-10-01T09:00:00.000Z' }));
    // The four lookups, played at the core's door.
    const facts: Record<string, unknown> = {};
    const asked: string[] = [];
    for (const path of ['../../../src/app/lib/core/wasm/aregoland_core.js', '../../../src/app/lib/core/wasm/aregoland_cards.js']) {
      const mod = await import(path);
      const proto = (mod as { AppCore: { prototype: { query: (c: unknown, q: string) => string } } }).AppCore.prototype;
      const real = proto.query;
      proto.query = function (card: unknown, q: string) {
        const o = JSON.parse(q) as Record<string, Record<string, unknown>>;
        const play = (k: string) => {
          asked.push(k);
          if (facts[k] === 'throw') throw new Error(`played: ${k} throws`);
          return JSON.stringify(facts[k]);
        };
        if (o.blocked?.q === 'has') return play('blocked');
        if (o.menschen?.q === 'gate' && o.menschen.kind === 'dropUnknown') return play('unknownDrop');
        if (o.groups?.q === 'vouched' && 'mine' in o.groups) return play('vouched');
        if (o.store?.q === 'coMember') return play('house');
        return real.call(this, card, q);
      };
    }
    const M = await import('../../../src/app/lib/p2p-manager');
    const steps: Array<Record<string, unknown>> = [];

    const drive = async (name: string, room: string, f: Record<string, unknown>, t: unknown, text: string) => {
      for (const k of ['blocked', 'unknownDrop', 'vouched', 'house']) delete facts[k];
      Object.assign(facts, f);
      asked.length = 0;
      const m = Object.create(M.P2PManager.prototype) as Record<string, unknown>;
      let out = 'dropped';
      m.registerStartBuffer = () => { out = 'on'; throw new Error('stop: past the gate'); };
      m.acknowledgeDroppedStranger = () => { out = 'acknowledged'; };
      m.peerForRoom = () => P;
      let threw: string | null = null;
      try {
        await (m.handleFrame as (c: unknown, d: unknown, o: unknown) => Promise<void>).call(m, { roomId: room, destroyed: false }, null, { text, innerMsg: { t } });
      } catch (e) {
        threw = (e as Error).message.startsWith('stop:') ? null : (e as Error).name;
      }
      steps.push({ name, room, facts: J(f), t: J(t), text, out, threw });
    };

    const ROOM = [ME, P].sort().join(':');
    const verdicts: Array<[string, Record<string, unknown>]> = [
      ['a contact', { blocked: false, unknownDrop: false }],
      ['blocked', { blocked: true, unknownDrop: true, vouched: true, house: true }],
      ['a stranger', { blocked: false, unknownDrop: true, vouched: false, house: false }],
      ['a vouched co-member', { blocked: false, unknownDrop: true, vouched: true, house: false }],
      ['a Haus member', { blocked: false, unknownDrop: true, vouched: false, house: true }],
      ['the blocked lookup throws', { blocked: 'throw', unknownDrop: true, vouched: false, house: false }],
      ['the unknown rule throws', { blocked: false, unknownDrop: 'throw', vouched: false, house: false }],
      ['the roster throws', { blocked: false, unknownDrop: true, vouched: 'throw', house: false }],
      ['the Haus throws', { blocked: false, unknownDrop: true, vouched: false, house: 'throw' }],
    ];
    for (const [who, f] of verdicts) {
      for (const t of TYPES) {
        const text = JSON.stringify(typeof t === 'string' && t ? { _t: t, x: 1 } : { x: 1 });
        await drive(`${who}: ${J(t)}`, ROOM, f, t, text);
      }
      // the inner `_t` decides group traffic, not the envelope type
      await drive(`${who}: msg carrying group_msg`, ROOM, f, 'msg', JSON.stringify({ _t: 'group_msg' }));
      await drive(`${who}: group_msg carrying msg`, ROOM, f, 'group_msg', JSON.stringify({ _t: 'msg' }));
      await drive(`${who}: text that does not parse`, ROOM, f, 'group_msg', '{kaputt');
    }
    const stranger = { blocked: false, unknownDrop: true, vouched: false, house: false };
    for (const [name, room] of [['no pair room', 'group-abc'], ['me twice', `${ME}:${ME}`], ['an empty peer', `${ME}:`], ['three parts', `${ME}:${P}:x`], ['peer first', `${P}:${ME}`], ['not my room', `${P}:d1d1d1d1d1d1d1d1d1d1d1d1`]]) {
      await drive(`room: ${name}`, room, stranger, 'msg', JSON.stringify({ _t: 'msg' }));
    }

    // The co-member rule on its own (the test mode asks it), and the area list.
    const passes: Array<Record<string, unknown>> = [];
    for (const t of TYPES) {
      for (const text of [JSON.stringify({ _t: t }), JSON.stringify({ _t: 'group_event' }), '']) {
        passes.push({ t: J(t), text, ret: M.coMemberFramePasses(t, text) });
      }
    }
    const areaTypes = (M as Record<string, unknown>).groupAreaFrameTypes
      ? (M as unknown as { groupAreaFrameTypes: () => readonly string[] }).groupAreaFrameTypes()
      : (M as unknown as { GROUP_AREA_FRAME_TYPES: readonly string[] }).GROUP_AREA_FRAME_TYPES;
    return { note: 'the live line\'s sender gate (4931d): each step a frame opened on a pair room with the lookups played, where it went; the co-member rule on its own.', steps, passes, areaTypes: [...areaTypes] };
  } finally {
    g.dispatchEvent = realDispatch;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ name: string; out: string }>;
  const any = (what: string, ok: boolean) => { if (!ok) problems.push(`rx-gate: no step where ${what}`); };
  any('a stranger was acknowledged', steps.some((s) => s.out === 'acknowledged'));
  any('a co-member frame passed', steps.some((s) => s.name.startsWith('a vouched co-member') && s.out === 'on'));
  any('a frame was dropped', steps.some((s) => s.out === 'dropped'));
  if (steps.length < 300) problems.push(`rx-gate: only ${steps.length} steps`);
  return problems;
}
