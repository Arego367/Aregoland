/**
 * The live line's chat fallback (4931j; `src/app/lib/p2p-manager.ts`, the
 * last branch of `handleFrame`; 507b/539a/1155d/1188/1758/1844/448ag): what
 * a frame that no envelope type took becomes — a control packet that lost
 * its envelope is never shown (a device roster with its sender, list and
 * stamp is lifted to its own handler), text that only looks like one
 * neither; an inline file (its kind by mime or a `voice.` name, its text);
 * a group text with its id and group (acknowledged once filed); a 1:1 text
 * with its id (send time, quote, call-back mark, a container comment;
 * acknowledged once filed); anything else as plain text.
 *
 * Every step hands one opened frame to the real manager's `handleFrame`
 * (the gate's lookups played as a contact); what reached the handlers and
 * the receipts is recorded. Replayed by the core in
 * `core/tests/vectors_chat_rx.rs`; written from HEAD's web file and through
 * the adapter over the core, the same.
 */
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
const ME = 'a1a1a1a1a1a1a1a1a1a1a1a1';
const P = 'c1c1c1c1c1c1c1c1c1c1c1c1';
const ROOM = [ME, P].sort().join(':');

export async function build() {
  const env = installEnv('chat-rx-4931j');
  const g = globalThis as Record<string, unknown>;
  g.dispatchEvent = () => true;
  if (!g.CustomEvent) g.CustomEvent = class { type: string; detail: unknown; constructor(t: string, i?: { detail?: unknown }) { this.type = t; this.detail = i?.detail; } };
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: ME, displayName: 'Ich', publicKeyJwk: { kty: 'EC' }, keyType: 'jwk', createdAt: '2026-10-01T09:00:00.000Z' }));
    for (const path of ['../../../src/app/lib/core/wasm/aregoland_core.js', '../../../src/app/lib/core/wasm/aregoland_cards.js']) {
      const mod = await import(path);
      const proto = (mod as { AppCore: { prototype: { query: (c: unknown, q: string) => string } } }).AppCore.prototype;
      const real = proto.query;
      proto.query = function (card: unknown, q: string) {
        const o = JSON.parse(q) as Record<string, Record<string, unknown>>;
        if (o.blocked?.q === 'has') return 'false';
        if (o.menschen?.q === 'gate' && o.menschen.kind === 'dropUnknown') return 'false';
        return real.call(this, card, q);
      };
    }
    const M = await import('../../../src/app/lib/p2p-manager');
    const steps: Array<Record<string, unknown>> = [];
    const drive = async (name: string, t: unknown, text: string) => {
      const m = new (M.P2PManager as unknown as new () => Record<string, unknown>)();
      const log: unknown[] = [];
      const msgOf = (msg: Record<string, unknown>) => ({ ...msg, timestamp: typeof msg.timestamp });
      m.messageCb = (r: string, msg: Record<string, unknown>) => { log.push(['message', r, msgOf(msg)]); return Promise.resolve('stored'); };
      m.groupMessageCb = (r: string, msg: Record<string, unknown>) => { log.push(['group', r, msgOf(msg)]); return Promise.resolve('stored'); };
      m.deviceRosterCb = (r: string, msg: unknown) => { log.push(['roster', r, msg]); };
      m.ackWhenFiled = (r: string, ids: unknown[], _f: unknown, how: string) => log.push(['ack', r, ids, how]);
      m.peerForRoom = () => P;
      let threw: string | null = null;
      try {
        await (m.handleFrame as (c: unknown, d: unknown, x: unknown) => Promise<void>).call(m, { roomId: ROOM, destroyed: false }, null, { text, innerMsg: { t } });
      } catch (e) { threw = (e as Error).name; }
      steps.push({ name, t: J(t), text, log: J(structuredClone(log)), threw });
    };
    const O = (o: Record<string, unknown>) => JSON.stringify(o);

    // ── not JSON, or JSON that is no packet ────────────────────────────────
    for (const [name, text] of [
      ['plain text', 'Hallo du'], ['broken JSON', '{kaputt'], ['a cut roster', '{"_t":"device_roster","senderDeviceId":"x'], ['a cut receipt', '{"_t":"pkt_ack","ids":['],
      ['null', 'null'], ['a number', '5'], ['a text', '"Hallo"'], ['a list', '[1,2]'], ['an empty object', '{}'], ['a quote of a control word', 'Ich schrieb "_t":"device_roster" ab'],
    ]) await drive(`text: ${name}`, 'msg', text);

    // ── control packets that lost their envelope ───────────────────────────
    const roster = { _t: 'device_roster', senderDeviceId: P, devices: [{ deviceId: P }], updatedAt: 5 };
    await drive('control: a roster', 'msg', O(roster));
    await drive('control: a roster without sender', 'msg', O({ ...roster, senderDeviceId: '' }));
    await drive('control: a roster whose list is no list', 'msg', O({ ...roster, devices: { a: 1 } }));
    await drive('control: a roster without stamp', 'msg', O({ ...roster, updatedAt: 0 }));
    await drive('control: a roster with an empty list', 'msg', O({ ...roster, devices: [] }));
    for (const t of ['id', 'pkt_ack', 'msg_ack', 'delivery_have', 'group_call_key', 'call', 'file_start', 'moment_chunk', 'calendar_invite']) {
      await drive(`control: ${t}`, 'msg', O({ _t: t, x: 1 }));
    }

    // ── an inline file ─────────────────────────────────────────────────────
    const F = (o: Record<string, unknown>) => O({ _t: 'file', fileName: 'a.txt', fileMime: 'text/plain', fileData: 'data:text/plain;base64,QQ', ...o });
    for (const [name, o] of [
      ['a file', {}], ['an image', { fileMime: 'image/png' }], ['an audio', { fileMime: 'audio/ogg' }], ['a voice name', { fileName: 'VOICE.webm', fileMime: '' }],
      ['no name', { fileName: undefined }], ['an empty name', { fileName: '' }], ['a name that is no text', { fileName: 7 }], ['a mime that is no text', { fileMime: 5 }],
      ['no mime', { fileMime: undefined }], ['no data', { fileData: undefined }],
    ] as Array<[string, Record<string, unknown>]>) await drive(`file: ${name}`, 'msg', F(o));

    // ── a group text ───────────────────────────────────────────────────────
    const G = (o: Record<string, unknown>) => O({ _t: 'group_msg', id: 'g-m1', groupId: 'g1', text: 'Hallo Gruppe', senderDeviceId: P, senderName: 'Pia', ...o });
    for (const [name, o] of [
      ['a group text', {}], ['no id', { id: '' }], ['no group', { groupId: undefined }], ['a send time', { at: 1_800_000_000_000 }], ['a send time that is no number', { at: 'gestern' }],
      ['a quote', { re: { id: 'm0', text: 'vorher', who: 'Pia' } }], ['a broken quote', { re: 5 }], ['members and meta', { members: [{ deviceId: P }], groupMeta: { name: 'G' } }], ['no text', { text: undefined }],
    ] as Array<[string, Record<string, unknown>]>) {
      await drive(`group: ${name}`, 'group_msg', G(o));
    }
    await drive('group: under the msg envelope', 'msg', G({}));

    // ── a 1:1 text ─────────────────────────────────────────────────────────
    const T = (o: Record<string, unknown>) => O({ _t: 'msg', id: 'm1', text: 'Hallo', ...o });
    for (const [name, o] of [
      ['a text', {}], ['no id', { id: undefined }], ['an empty id', { id: '' }], ['a send time', { at: 1_800_000_000_000 }], ['a send time that is no number', { at: '1' }],
      ['a quote', { re: { id: 'm0', text: 'vorher', who: 'Pia' } }], ['a broken quote', { re: 'x' }], ['a call-back', { cb: 1 }], ['a call-back that is true', { cb: true }],
      ['a container comment', { relatedTaskId: 't1', relatedTaskTitle: 'Einkauf' }], ['an empty container id', { relatedTaskId: '', relatedTaskTitle: 'Einkauf' }],
      ['a container comment without title', { relatedTaskId: 't1' }], ['no text', { text: undefined }], ['a text that is no text', { text: 5 }],
    ] as Array<[string, Record<string, unknown>]>) await drive(`msg: ${name}`, 'msg', T(o));
    await drive('msg: another inner type', 'msg', O({ _t: 'hallo', id: 'm1', text: 'x' }));
    await drive('msg: no inner type', 'msg', O({ id: 'm1', text: 'x' }));
    for (const t of [undefined, 'whatever', 5]) await drive(`envelope: ${J(t)}`, t, T({}));
    return { note: 'the live line\'s chat fallback (4931j): each step one opened frame through the real manager\'s handleFrame, what reached the handlers and the receipts.', room: ROOM, steps };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ name: string; log: string }>;
  const any = (what: string, ok: boolean) => { if (!ok) problems.push(`chat-rx: no step where ${what}`); };
  any('a roster was lifted', steps.some((s) => s.log.includes('"roster"')));
  any('a group text was acknowledged', steps.some((s) => s.name.startsWith('group:') && s.log.includes('"ack"')));
  any('a control packet was dropped', steps.some((s) => s.name.startsWith('control:') && s.log === '[]'));
  if (steps.length < 50) problems.push(`chat-rx: only ${steps.length} steps`);
  return problems;
}
