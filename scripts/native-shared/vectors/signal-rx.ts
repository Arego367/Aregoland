/**
 * The live line's chat and house signals (4931ad; `src/app/lib/p2p-manager.ts`,
 * the special branches of `handleFrame`; 380a/1039b/3300g/4349/4354m): an
 * edit needs a text message id and a text, a delete a text message id —
 * malformed they are acknowledged as never filed; a clear counts even with
 * an old sender's body; the gone slot packets are acknowledged as never
 * filed; an MLS welcome needs version 1, a welcome text and a house id, and
 * from a Nest counts as filed only once the house took it; a profile share
 * needs its sender and a profile, a deletion or an avatar chunk; a device
 * roster its sender, a device list and a stamp.
 *
 * Every step hands one opened frame to the real manager's `handleFrame`
 * (the gate's lookups played as a contact), the handlers standing in; what
 * reached them, the receipts with their verdicts and the Nest's verdict are
 * recorded. Replayed by the core in `core/tests/vectors_signal_rx.rs`;
 * written from HEAD's web file and through the adapter over the core, the
 * same.
 */
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
const ME = 'a1a1a1a1a1a1a1a1a1a1a1a1';
const P = 'c1c1c1c1c1c1c1c1c1c1c1c1';
const ROOM = [ME, P].sort().join(':');

export async function build() {
  const env = installEnv('signal-rx-4931ad');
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
    const drive = async (name: string, t: string, text: string, welcome: 'yes' | 'no' | 'throws' | 'rejects' = 'yes') => {
      const m = new (M.P2PManager as unknown as new () => Record<string, unknown>)();
      const log: unknown[] = [];
      const pending: Array<Promise<unknown>> = [];
      const rec = (name: string, out: unknown) => (...a: unknown[]) => { log.push(['handler', name, ...a]); return out; };
      m.messageEditCb = rec('edit', Promise.resolve({ filed: 'yes' }));
      m.messageDeleteCb = rec('delete', Promise.resolve({ filed: 'yes' }));
      m.chatClearCb = rec('clear', Promise.resolve({ filed: 'yes' }));
      m.profileShareCb = rec('profile', undefined);
      m.deviceRosterCb = rec('roster', undefined);
      m.mlsWelcomeCb = (...a: unknown[]) => {
        log.push(['handler', 'welcome', ...a]);
        if (welcome === 'throws') throw new Error('welcome');
        if (welcome === 'rejects') return Promise.reject(new Error('welcome'));
        return Promise.resolve(welcome === 'yes');
      };
      m.ackWhenFiled = (r: string, ids: unknown[], filed: unknown, how: string) => {
        const at = log.length;
        log.push(['ack', r, ids, how, null]);
        pending.push(Promise.resolve(filed).then((v) => { (log[at] as unknown[])[4] = v ?? null; }));
      };
      m.peerForRoom = () => P;
      const verdicts: Array<Promise<boolean>> = [];
      m.nestIngestVerdicts = verdicts;
      let threw: string | null = null;
      try {
        await (m.handleFrame as (c: unknown, d: unknown, x: unknown) => Promise<void>).call(m, { roomId: ROOM, destroyed: false }, null, { text, innerMsg: { t } });
      } catch (e) { threw = (e as Error).name; }
      await Promise.all(pending);
      const nest = await Promise.all(verdicts);
      steps.push({ name, t, text, welcome, log: J(structuredClone(log)), nest: J(nest), threw });
    };
    const O = (o: unknown) => JSON.stringify(o);

    // ── edits and deletions ────────────────────────────────────────────────
    for (const [t, base] of [['msg_edit', { msgId: 'm1', text: 'neu' }], ['msg_delete', { msgId: 'm1' }]] as Array<[string, Record<string, unknown>]>) {
      await drive(`${t}: whole`, t, O({ _t: t, ...base, _ob: 'ob-1' }));
      await drive(`${t}: without receipt id`, t, O({ _t: t, ...base }));
      await drive(`${t}: an empty receipt id`, t, O({ _t: t, ...base, _ob: '' }));
      await drive(`${t}: a receipt id that is a number`, t, O({ _t: t, ...base, _ob: 7 }));
      await drive(`${t}: no message id`, t, O({ _t: t, ...base, msgId: undefined, _ob: 'ob-1' }));
      await drive(`${t}: an empty message id`, t, O({ _t: t, ...base, msgId: '', _ob: 'ob-1' }));
      await drive(`${t}: a message id that is a number`, t, O({ _t: t, ...base, msgId: 5, _ob: 'ob-1' }));
      await drive(`${t}: another inner type`, t, O({ _t: 'x', ...base, _ob: 'ob-1' }));
      await drive(`${t}: null`, t, 'null');
      await drive(`${t}: not JSON`, t, '{kaputt');
      await drive(`${t}: a list`, t, '[1]');
    }
    await drive('msg_edit: an empty text', 'msg_edit', O({ _t: 'msg_edit', msgId: 'm1', text: '', _ob: 'ob-1' }));
    await drive('msg_edit: a text that is a number', 'msg_edit', O({ _t: 'msg_edit', msgId: 'm1', text: 5, _ob: 'ob-1' }));
    await drive('msg_edit: no text', 'msg_edit', O({ _t: 'msg_edit', msgId: 'm1', _ob: 'ob-1' }));

    // ── a clear ────────────────────────────────────────────────────────────
    for (const [name, text] of [['whole', O({ _t: 'chat_clear', _ob: 'ob-1' })], ['without receipt id', O({ _t: 'chat_clear' })], ['an empty receipt id', O({ _t: 'chat_clear', _ob: '' })],
      ['a receipt id that is a number', O({ _t: 'chat_clear', _ob: 7 })], ['an old body', 'clear'], ['null', 'null'], ['another inner type', O({ _t: 'x', _ob: 'ob-1' })]]) {
      await drive(`chat_clear: ${name}`, 'chat_clear', text);
    }

    // ── the gone slot packets ──────────────────────────────────────────────
    for (const t of ['slot_request', 'slot_response', 'slot_withdraw']) {
      await drive(`${t}: with receipt id`, t, O({ _t: t, _ob: 'ob-1' }));
      await drive(`${t}: an empty receipt id`, t, O({ _t: t, _ob: '' }));
      await drive(`${t}: a receipt id that is a number`, t, O({ _t: t, _ob: 7 }));
      await drive(`${t}: without receipt id`, t, O({ _t: t }));
      await drive(`${t}: null`, t, 'null');
      await drive(`${t}: not JSON`, t, '{kaputt');
    }

    // ── an MLS welcome ─────────────────────────────────────────────────────
    const W = (o: Record<string, unknown> = {}) => O({ v: 1, welcome: 'AAAA', spaceId: 'h1', ...o });
    await drive('mls_welcome: taken', 'mls_welcome', W());
    await drive('mls_welcome: the house says no', 'mls_welcome', W(), 'no');
    await drive('mls_welcome: the handler throws', 'mls_welcome', W(), 'throws');
    await drive('mls_welcome: the handler fails', 'mls_welcome', W(), 'rejects');
    for (const [name, o] of [['version 2', { v: 2 }], ['version as text', { v: '1' }], ['no welcome', { welcome: undefined }], ['a welcome that is no text', { welcome: 5 }], ['an empty welcome', { welcome: '' }],
      ['no house', { spaceId: undefined }], ['an empty house', { spaceId: '' }]] as Array<[string, Record<string, unknown>]>) {
      await drive(`mls_welcome: ${name}`, 'mls_welcome', W(o));
    }
    await drive('mls_welcome: null', 'mls_welcome', 'null');
    await drive('mls_welcome: not JSON', 'mls_welcome', '{kaputt');

    // ── a profile share ────────────────────────────────────────────────────
    const S = (o: Record<string, unknown>) => O({ _t: 'profile_share', senderDeviceId: P, ...o });
    for (const [name, o] of [['a profile', { profile: { name: 'Pia' } }], ['a deletion', { deleted: true }], ['an avatar chunk', { avatarChunk: { idx: 0 } }], ['nothing to share', {}],
      ['an empty profile', { profile: '' }], ['no sender', { senderDeviceId: '', profile: { name: 'Pia' } }], ['another inner type', { _t: 'x', profile: {} }]] as Array<[string, Record<string, unknown>]>) {
      await drive(`profile_share: ${name}`, 'profile_share', S(o));
    }
    await drive('profile_share: null', 'profile_share', 'null');

    // ── a device roster ────────────────────────────────────────────────────
    const R = (o: Record<string, unknown>) => O({ _t: 'device_roster', senderDeviceId: P, devices: [{ deviceId: P }], updatedAt: 5, ...o });
    for (const [name, o] of [['whole', {}], ['an empty list', { devices: [] }], ['a list that is no list', { devices: { a: 1 } }], ['no stamp', { updatedAt: 0 }], ['no sender', { senderDeviceId: '' }],
      ['another inner type', { _t: 'x' }]] as Array<[string, Record<string, unknown>]>) {
      await drive(`device_roster: ${name}`, 'device_roster', R(o));
    }
    await drive('device_roster: null', 'device_roster', 'null');
    return { note: 'the live line\'s chat and house signals (4931ad): each step one opened frame through the real manager\'s handleFrame, what reached the handlers, the receipts with their verdicts and the Nest\'s verdict.', room: ROOM, steps };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ name: string; log: string; nest: string }>;
  const any = (what: string, ok: boolean) => { if (!ok) problems.push(`signal-rx: no step where ${what}`); };
  any('a malformed edit was acknowledged as never filed', steps.some((s) => s.name.startsWith('msg_edit: no message id') && s.log.includes('"ack"')));
  any('a welcome gave the Nest its verdict', steps.some((s) => s.nest === '[true]'));
  any('a roster was taken', steps.some((s) => s.log.includes('"roster"')));
  if (steps.length < 60) problems.push(`signal-rx: only ${steps.length} steps`);
  return problems;
}
