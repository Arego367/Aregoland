/**
 * The live line's small receive rules (4931b; `src/app/lib/internal-control-types.ts`,
 * 507b/539a, and `src/app/lib/reply-quote.ts`, 3382y): which `_t` is an
 * internal packet never shown as chat (every listed type, the chat types,
 * other names and shapes), which raw text carries such a packet's marker
 * (spaces of every kind around the colon, the first match only, an empty
 * type, a cut frame, a doubly encoded text), and the quote of a reply — out
 * (`replyForWire`: own, the other's, a circle member's, cut at 400 units,
 * half a surrogate pair), from the wire (`readWireReply`: ids and authors of
 * 1–200 units, the shapes refused), labelled by the receiver
 * (`replyFromWire`: from the own history first, else `mine`/`by`; each name
 * lookup the web made recorded) and for a resend (`replyOfStored`).
 *
 * Every step names its function (`fn`), its arguments (`args`, JSON text
 * each), what came out (`ret`, JSON text or `throws <name>`) and the lookups
 * it made (`calls`). Replayed by the core in `core/tests/vectors_wire_small.rs`;
 * written from HEAD's web files and through the adapters over the core, the same.
 */
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

export async function build() {
  const env = installEnv('wire-small-4931b');
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    const C = await import('../../../src/app/lib/internal-control-types');
    const R = await import('../../../src/app/lib/reply-quote');
    const has = (t: unknown): boolean => {
      const c = C as Record<string, unknown>;
      if (typeof c.isInternalControlType === 'function') return (c.isInternalControlType as (t: unknown) => boolean)(t);
      return (c.INTERNAL_CONTROL_TYPES as ReadonlySet<string>).has(t as string);
    };
    const steps: Array<Record<string, unknown>> = [];
    let calls: unknown[][] = [];
    const add = (name: string, fn: string, args: Record<string, unknown>, run: () => unknown) => {
      calls = [];
      let ret: string | null;
      try {
        ret = J(run());
      } catch (e) {
        ret = `throws ${(e as Error).name}`;
      }
      steps.push({ name, fn, args: Object.fromEntries(Object.entries(args).map(([k, v]) => [k, J(v)])), ret, calls: J(calls) });
    };

    // ── internal packets ──────────────────────────────────────────────────
    const listed = [
      'device_roster', 'profile_share', 'calendar_invite', 'calendar_invite_cancel', 'calendar_rsvp',
      'calendar_proposal', 'calendar_proposal_response', 'slot_request', 'slot_response', 'slot_withdraw',
      'event_alternative_proposal', 'history_restore_request', 'history_restore_chunk', 'calendar_resync_offer',
      'booking_relay', 'absence_relay', 'task_invite', 'task_status_update', 'task_list_invite',
      'task_list_item_status', 'task_list_invite_revoke', 'task_invite_revoke', 'task_invite_decline',
      'task_approval_report', 'task_approval_decision', 'moment_start', 'moment_chunk', 'moment_revoke',
      'moment_react', 'moment_comment', 'moment_media_hold', 'moment_media_request', 'group_call_ring',
      'group_call_cancel', 'group_call_key', 'group_call_live', 'pocket_money_config', 'pocket_money_entry',
      'pocket_money_request', 'family_reward', 'family_round', 'nest_invite', 'nest_invite_answer', 'family_group', 'group_areas', 'pinboard_post',
      'bring_list_post', 'food_offer_post', 'meal_suggestion_post', 'shopping_list_post', 'poll_post',
      'timetable_plan', 'cost_item', 'budget_item', 'attachment_start', 'attachment_chunk', 'room_task_upsert',
      'room_task_remove', 'room_task_comment', 'group_event', 'mls_welcome', 'group_file_start',
      'group_file_chunk', 'file_start', 'file_chunk', 'file_resume', 'pkt_ack', 'delivery_state_request',
      'delivery_state', 'delivery_have_request', 'delivery_have',
    ];
    const others: unknown[] = ['msg', 'group_msg', 'file', '', 'Device_roster', 'device_roster ', 'msg_ack', 'call', 'id',
      'constructor', '__proto__', 'toString', 'hasOwnProperty', 5, 0, true, null, undefined, {}, ['device_roster']];
    for (const t of [...listed, ...others]) add(`internal: ${J(t)}`, 'internal', { t }, () => has(t));

    const raws: unknown[] = [
      'Hallo',
      'device_roster',
      '{"_t":"device_roster"}',
      '{"_t":"device_roster","devices":[]}',
      '{"_t" : "pkt_ack"}',
      '{"_t"\t:\n"moment_chunk"}',
      '{"_t"\u00a0:\u2028"file_chunk"}',
      '{"_t"\u3000:\ufeff"poll_post"}',
      '{"_t"\u0085:"poll_post"}',
      '{"_t":"msg"}',
      '{"_t":"group_msg","text":"x"}',
      '{"_t":"msg","inner":{"_t":"pkt_ack"}}',
      '{"_t":"","x":"y","_t":"pkt_ack"}',
      '{"_t":"device_ros',
      '{"_t":"device_roster2"}',
      '{"_t":"Device_Roster"}',
      '"{\\"_t\\":\\"device_roster\\"}"',
      "{'_t':'device_roster'}",
      '{"_t":device_roster}',
      'Schau: "_t": "group_event" steht hier',
      '"_t":"group_event"',
      '"_t""_t":"group_event"',
      '"_t"::"group_event"',
      '{"_t":"pkt\nack"}',
      '{"_t":"\ud83d"}',
      '\ud83d{"_t":"mls_welcome"}',
      '',
      5, null, undefined, { _t: 'device_roster' }, ['{"_t":"device_roster"}'],
    ];
    for (const raw of raws) add(`looks internal: ${J(raw)}`, 'looksInternal', { raw }, () => C.looksLikeInternalControlText(raw));

    // ── the quote of a reply, out ─────────────────────────────────────────
    const mine = { id: 'm1', text: 'Hallo von A 1', sender: 'me', timestamp: '', status: 'sent', type: 'text' };
    const theirs = { id: 't1', text: 'Hallo von B', sender: 'them', timestamp: '', status: 'delivered', type: 'text' };
    const member = { ...theirs, id: 'g1', senderLabel: 'Carla', senderDeviceId: 'dev-carla' };
    const long = 'x'.repeat(399) + '\ud83d\ude00' + 'y';
    const forWire: Array<[string, unknown, unknown]> = [
      ['own', mine, undefined],
      ['own with author', mine, 'dev-me'],
      ['own with an empty author', mine, ''],
      ['the other\'s', theirs, undefined],
      ['the other\'s with author', theirs, 'dev-me'],
      ['a member\'s', member, 'dev-me'],
      ['a member\'s with an empty device', { ...member, senderDeviceId: '' }, 'dev-me'],
      ['a long text', { ...mine, text: 'x'.repeat(1000) }, undefined],
      ['half a surrogate pair at the cut', { ...mine, text: long }, undefined],
      ['exactly 400', { ...mine, text: 'z'.repeat(400) }, undefined],
      ['no text', { id: 'n1', sender: 'me' }, undefined],
      ['text null', { id: 'n2', text: null, sender: 'them' }, undefined],
      ['text a number', { id: 'n3', text: 5, sender: 'them' }, undefined],
      ['text an array', { id: 'n4', text: ['a', 'b'], sender: 'them' }, undefined],
      ['no id', { text: 'ohne', sender: 'them' }, undefined],
      ['a number id', { id: 7, text: 'n', sender: 'me' }, 'dev-me'],
      ['a lone surrogate', { id: 'l\udc00', text: 'a\udc00b', sender: 'them', senderDeviceId: 'd\ud800' }, undefined],
      ['no sender', { id: 's1', text: 'x' }, 'dev-me'],
      ['null', null, undefined],
    ];
    for (const [name, quoted, author] of forWire) add(`for wire: ${name}`, 'forWire', { quoted, author }, () => R.replyForWire(quoted as never, author as never));

    const reads: Array<[string, unknown]> = [
      ['a valid re', { id: 'm1', text: 'a', mine: true }],
      ['with by', { id: 'm1', text: 'a', mine: false, by: 'dev-carla' }],
      ['undefined', undefined],
      ['a text', 'x'],
      ['null', null],
      ['a number', 5],
      ['an array', [{ id: 'm1', text: 'a', mine: true }]],
      ['an empty id', { id: '', text: 'a', mine: true }],
      ['a number id', { id: 1, text: 'a', mine: true }],
      ['an id of 200', { id: 'i'.repeat(200), text: 'a', mine: true }],
      ['an id of 201', { id: 'i'.repeat(201), text: 'a', mine: true }],
      ['text no string', { id: 'm1', text: 5, mine: true }],
      ['no mine', { id: 'm1', text: 'a' }],
      ['mine a text', { id: 'm1', text: 'a', mine: 'true' }],
      ['mine a number', { id: 'm1', text: 'a', mine: 1 }],
      ['a long text, by no text', { id: 'm1', text: 'y'.repeat(5000), mine: false, by: 7 }],
      ['half a surrogate pair at the cut', { id: 'm1', text: long, mine: false }],
      ['by empty', { id: 'm1', text: 'a', mine: false, by: '' }],
      ['by 200', { id: 'm1', text: 'a', mine: false, by: 'b'.repeat(200) }],
      ['by 201', { id: 'm1', text: 'a', mine: false, by: 'b'.repeat(201) }],
      ['more members', { by: 'd', mine: true, text: 't', id: 'x', extra: 1 }],
      ['an empty text', { id: 'm1', text: '', mine: true }],
      ['a lone surrogate', { id: '\ud800', text: '\udfff', mine: false, by: '\ud800' }],
    ];
    for (const [name, raw] of reads) add(`read: ${name}`, 'read', { raw }, () => R.readWireReply(raw));

    // ── the receiver labels it ────────────────────────────────────────────
    const names: Record<string, string> = { 'dev-carla': 'Carla', 'dev-bert': 'Bert' };
    const isMeOf = (mineIds: string[]) => (id: string) => { const r = mineIds.includes(id); calls.push(['isMe', id, r]); return r; };
    const nameOf = (id: string) => { const r = names[id] ?? '?'; calls.push(['nameOf', id, r]); return r; };
    const from: Array<[string, unknown, unknown[], unknown, string[]]> = [
      ['1:1 own message from the history', { id: 'm1', text: 'Hallo von A 1', mine: false }, [mine], 'Test-M4b', ['dev-me']],
      ['1:1 sender\'s message from the history', { id: 't1', text: 'Hallo von B', mine: true }, [theirs], 'Test-M4b', ['dev-me']],
      ['no history, mine', { id: 'zz', text: 'weg', mine: true }, [], 'Test-M4b', ['dev-me']],
      ['no history 1:1, not mine', { id: 'zz', text: 'weg', mine: false }, [], 'Test-M4b', ['dev-me']],
      ['no history circle, by a member', { id: 'zz', text: 'weg', mine: false, by: 'dev-carla' }, [], 'Bert', []],
      ['no history circle, by me', { id: 'zz', text: 'weg', mine: false, by: 'dev-me' }, [], 'Bert', ['dev-me']],
      ['circle from the history', { id: 'g1', text: 'anders', mine: false, by: 'dev-carla' }, [member], 'Bert', []],
      ['history without label, with device', { id: 'g2', text: 'r', mine: false }, [{ ...theirs, id: 'g2', senderDeviceId: 'dev-bert' }], 'Anna', []],
      ['history without label or device', { id: 't1', text: 'r', mine: false }, [theirs], 'Anna', []],
      ['history with an empty text', { id: 't1', text: 'vom Draht', mine: true }, [{ ...theirs, text: '' }], 'Anna', []],
      ['history with a long text', { id: 't1', text: 'kurz', mine: true }, [{ ...theirs, text: long }], 'Anna', []],
      ['history with an empty label', { id: 'g1', text: 'r', mine: false }, [{ ...member, senderLabel: '' }], 'Anna', []],
      ['the first of two in the history', { id: 'd1', text: 'r', mine: false }, [{ ...theirs, id: 'd1', text: 'eins' }, { ...mine, id: 'd1', text: 'zwei' }], 'Anna', []],
      ['another id in the history', { id: 'other', text: 'r', mine: true }, [mine, theirs], 'Anna', []],
      ['an empty sender name', { id: 'zz', text: 'r', mine: true }, [], '', []],
      ['by unknown', { id: 'zz', text: 'r', mine: false, by: 'dev-x' }, [], 'Anna', []],
      ['history text missing', { id: 'q1', text: 'r', mine: false }, [{ id: 'q1', sender: 'them' }], 'Anna', []],
      ['a lone surrogate', { id: 'l1', text: 'a\ud800', mine: true }, [], 'B\udc00', []],
    ];
    for (const [name, re, history, senderName, mineIds] of from) {
      add(`from wire: ${name}`, 'fromWire', { re, history, senderName, mine: mineIds }, () => R.replyFromWire(re as never, history as never, senderName as string, isMeOf(mineIds), nameOf));
    }

    const stored: Array<[string, unknown, unknown[], unknown]> = [
      ['quote from the history', { ...theirs, id: 'r1', sender: 'me', replyTo: { id: 'm1', text: 'Hallo von A 1', sender: 'Du' } }, [mine], undefined],
      ['quote from the history, author', { ...theirs, id: 'r1', sender: 'me', replyTo: { id: 'm1', text: 'x', sender: 'Du' } }, [mine], 'dev-me'],
      ['a member\'s from the history', { ...mine, id: 'r1', replyTo: { id: 'g1', text: 'x', sender: 'Carla' } }, [member], 'dev-me'],
      ['no original, Du', { ...mine, id: 'r2', replyTo: { id: 'gone', text: 'alt', sender: 'Du' } }, [], undefined],
      ['no original, a name', { ...mine, id: 'r3', replyTo: { id: 'gone', text: 'alt', sender: 'Anna' } }, [], undefined],
      ['no original, long text', { ...mine, id: 'r3', replyTo: { id: 'gone', text: long, sender: 'Du' } }, [], undefined],
      ['no original, no text', { ...mine, id: 'r3', replyTo: { id: 'gone', sender: 'Du' } }, [], undefined],
      ['no reply', mine, [mine], undefined],
      ['reply without id', { ...mine, replyTo: { text: 'x', sender: 'Du' } }, [], undefined],
      ['reply with an empty id', { ...mine, replyTo: { id: '', text: 'x', sender: 'Du' } }, [], undefined],
      ['reply null', { ...mine, replyTo: null }, [], undefined],
      ['a number id found', { ...mine, replyTo: { id: 7, text: 'x', sender: 'Du' } }, [{ ...theirs, id: 7 }], undefined],
      ['the first of two', { ...mine, replyTo: { id: 'd1', text: 'x', sender: 'Du' } }, [{ ...theirs, id: 'd1', text: 'eins' }, { ...mine, id: 'd1', text: 'zwei' }], 'dev-me'],
    ];
    for (const [name, msg, history, author] of stored) add(`of stored: ${name}`, 'ofStored', { msg, history, author }, () => R.replyOfStored(msg as never, history as never, author as never));

    return { note: 'the live line\'s small receive rules (4931b): each step one function with its arguments, its answer and the name lookups it made.', steps };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ name: string; fn: string; ret: string | null }>;
  const any = (what: string, ok: boolean) => { if (!ok) problems.push(`wire-small: no step where ${what}`); };
  any('an internal type was found', steps.some((s) => s.fn === 'internal' && s.ret === 'true'));
  any('a marker was found', steps.some((s) => s.fn === 'looksInternal' && s.ret === 'true'));
  any('a quote was read', steps.some((s) => s.fn === 'read' && s.ret !== 'null'));
  if (steps.length < 150) problems.push(`wire-small: only ${steps.length} steps`);
  return problems;
}
