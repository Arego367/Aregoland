/**
 * The live line's packet table (4931aa; `src/app/lib/p2p-manager.ts`, the
 * uniform branches of `handleFrame`; 1645a/1740/1758l/1758m/1844/1975/
 * 4348d/4349b/4349c/4350a–e): for 46 envelope types the inner type must be
 * the envelope's (and a group event its group, a history or resync packet
 * its request id), the packet goes to its handler and its receipt id is
 * acknowledged once the handler filed it — as it came when it is set, only
 * a text one for history and resync packets, and split off the packet
 * (the handler gets the rest) for relays, pocket money, the shopping list,
 * the family round and room tasks; group call frames have no receipt.
 *
 * Every step hands one opened frame to the real manager's `handleFrame`
 * (the gate's lookups played as a contact), every handler standing in;
 * what reached the handlers and the receipts is recorded. Replayed by the
 * core in `core/tests/vectors_packet_rx.rs`; written from HEAD's web file
 * and through the adapter over the core, the same.
 */
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
const ME = 'a1a1a1a1a1a1a1a1a1a1a1a1';
const P = 'c1c1c1c1c1c1c1c1c1c1c1c1';
const ROOM = [ME, P].sort().join(':');

/** The envelope types, their handler, their receipt form and a field they need. */
export const TABLE: Array<[string, string, 'truthy' | 'split' | 'text' | 'none', string | null]> = [
  ['calendar_invite', 'calendarInviteCb', 'truthy', null],
  ['calendar_invite_cancel', 'calendarInviteCancelCb', 'truthy', null],
  ['calendar_rsvp', 'calendarRsvpCb', 'truthy', null],
  ['calendar_proposal', 'calendarProposalCb', 'truthy', null],
  ['calendar_proposal_response', 'calendarProposalResponseCb', 'truthy', null],
  ['event_alternative_proposal', 'eventAlternativeProposalCb', 'truthy', null],
  ['booking_relay', 'bookingRelayCb', 'split', null],
  ['absence_relay', 'absenceRelayCb', 'split', null],
  ['moment_revoke', 'momentRevokeCb', 'truthy', null],
  ['moment_react', 'momentReactCb', 'truthy', null],
  ['moment_comment', 'momentCommentCb', 'truthy', null],
  ['group_call_ring', 'groupCallRingCb', 'none', null],
  ['group_call_cancel', 'groupCallCancelCb', 'none', null],
  ['group_call_live', 'groupCallLiveCb', 'none', null],
  ['group_call_key', 'groupCallKeyCb', 'none', null],
  ['pocket_money_config', 'pocketMoneyConfigCb', 'split', null],
  ['group_areas', 'groupAreaConfigCb', 'truthy', null],
  ['pinboard_post', 'pinboardCb', 'truthy', null],
  ['bring_list_post', 'bringListCb', 'truthy', null],
  ['meal_suggestion_post', 'mealSuggestionCb', 'truthy', null],
  ['food_offer_post', 'foodOfferCb', 'truthy', null],
  ['shopping_list_post', 'shoppingListCb', 'split', null],
  ['poll_post', 'pollCb', 'truthy', null],
  ['timetable_plan', 'timetableCb', 'truthy', null],
  ['cost_item', 'costItemCb', 'truthy', null],
  ['budget_item', 'budgetItemCb', 'truthy', null],
  ['pocket_money_entry', 'pocketMoneyEntryCb', 'split', null],
  ['pocket_money_request', 'pocketMoneyRequestCb', 'split', null],
  ['family_reward', 'familyRewardCb', 'truthy', null],
  ['family_round', 'familyRoundCb', 'split', null],
  ['nest_invite', 'nestInviteCb', 'split', 'invite'],
  ['nest_invite_answer', 'nestInviteAnswerCb', 'split', 'answer'],
  ['task_invite', 'taskInviteCb', 'truthy', null],
  ['task_status_update', 'taskStatusUpdateCb', 'truthy', null],
  ['task_list_invite', 'taskListInviteCb', 'truthy', null],
  ['task_list_item_status', 'taskListItemStatusCb', 'truthy', null],
  ['task_list_invite_revoke', 'taskListInviteRevokeCb', 'truthy', null],
  ['task_invite_revoke', 'taskInviteRevokeCb', 'truthy', null],
  ['task_invite_decline', 'taskInviteDeclineCb', 'truthy', null],
  ['task_approval_report', 'taskApprovalReportCb', 'truthy', null],
  ['task_approval_decision', 'taskApprovalDecisionCb', 'truthy', null],
  ['room_task_upsert', 'roomTaskUpsertCb', 'split', null],
  ['room_task_remove', 'roomTaskRemoveCb', 'split', null],
  ['room_task_comment', 'roomTaskCommentCb', 'split', null],
  ['group_event', 'groupEventCb', 'truthy', 'groupId'],
  ['history_restore_request', 'historyRestoreRequestCb', 'text', 'requestId'],
  ['history_restore_chunk', 'historyRestoreChunkCb', 'text', 'requestId'],
  ['calendar_resync_offer', 'calendarResyncOfferCb', 'text', 'requestId']
];

export async function build() {
  const env = installEnv('packet-rx-4931aa');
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
    const drive = async (name: string, t: string, text: string) => {
      const m = new (M.P2PManager as unknown as new () => Record<string, unknown>)();
      const log: unknown[] = [];
      for (const [, cb] of TABLE) m[cb] = (r: string, msg: unknown) => { log.push(['handler', cb, r, msg]); return Promise.resolve({ filed: 'yes' }); };
      m.ackWhenFiled = (r: string, ids: unknown[], f: unknown, how: string) => log.push(['ack', r, ids, how, f instanceof Promise]);
      m.peerForRoom = () => P;
      let threw: string | null = null;
      try {
        await (m.handleFrame as (c: unknown, d: unknown, x: unknown) => Promise<void>).call(m, { roomId: ROOM, destroyed: false }, null, { text, innerMsg: { t } });
      } catch (e) { threw = (e as Error).name; }
      steps.push({ name, t, text, log: J(structuredClone(log)), threw });
    };
    for (const [t, , form, need] of TABLE) {
      const base: Record<string, unknown> = { _t: t, id: 'p1', a: 1, ...(need ? { [need]: 'r1' } : {}) };
      const O = (o: Record<string, unknown>) => JSON.stringify({ ...base, ...o });
      await drive(`${t}: with a receipt id`, t, O({ _ob: 'ob-1' }));
      await drive(`${t}: a receipt id that is a number`, t, O({ _ob: 7 }));
      await drive(`${t}: an empty receipt id`, t, O({ _ob: '' }));
      await drive(`${t}: no receipt id`, t, O({}));
      await drive(`${t}: the receipt id first`, t, JSON.stringify({ _ob: 'ob-2', ...base }));
      await drive(`${t}: another inner type`, t, O({ _t: 'x', _ob: 'ob-1' }));
      await drive(`${t}: no inner type`, t, JSON.stringify({ id: 'p1', _ob: 'ob-1' }));
      await drive(`${t}: not JSON`, t, '{kaputt');
      await drive(`${t}: null`, t, 'null');
      await drive(`${t}: a list`, t, '[1]');
      if (need) {
        await drive(`${t}: no ${need}`, t, JSON.stringify({ _t: t, id: 'p1', _ob: 'ob-1' }));
        await drive(`${t}: an empty ${need}`, t, O({ [need]: '', _ob: 'ob-1' }));
      }
      if (form === 'split') await drive(`${t}: only the receipt id`, t, JSON.stringify({ _t: t, _ob: 'ob-3' }));
    }
    return { note: 'the live line\'s packet table (4931aa): each step one opened frame through the real manager\'s handleFrame, what reached the handlers and the receipts.', room: ROOM, table: TABLE, steps };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ name: string; t: string; log: string }>;
  for (const [t] of TABLE) {
    if (!steps.some((s) => s.t === t && s.log.includes('"handler"'))) problems.push(`packet-rx: ${t} never reached its handler`);
  }
  if (!steps.some((s) => s.log.includes('"ack"'))) problems.push('packet-rx: no step was acknowledged');
  if (steps.length < 400) problems.push(`packet-rx: only ${steps.length} steps`);
  return problems;
}
