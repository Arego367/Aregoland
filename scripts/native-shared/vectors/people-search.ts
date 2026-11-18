/**
 * Menschen search vectors (cover 4458, piece 4458d; card 4 4.x search,
 * 1021s, 2943 K7, 3301 H5b): `searchMenschen` of `src/app/lib/menschen-search.ts`,
 * written by the web app's own code before it ran on the core —
 *
 *   * people and rooms by name (the entries the caller hands in, so every
 *     filter in front holds), lower-cased the German way;
 *   * text messages of the 1:1 and group chats (a chat whose row is not in
 *     the list is not searched; a chat of a person's other device leads to
 *     the person's row over the PROVEN index; a hidden identity's chat is
 *     not searched) and of the house rooms (the channel's house must be in
 *     the list), newest first;
 *   * the call log: by name, by date and time as the list shows it, by the
 *     kind words, by duration — only for a visible, not blocked, not hidden
 *     contact.
 *
 * Seeded over the stores the search reads (chats, histories, house chats,
 * houses, call log, block list, identities) and the server's family groups
 * through a stubbed `/call/guardian-targets` answer. Each step records what
 * the adapter hands the core from other cards and the platform (`in`): the
 * proven index's inputs, which chats and calls are hidden, each call's date
 * and time as the list prints them. Zone Europe/Berlin. Built in a process of
 * its own (`isolated.ts`); the committed file is the web app's behaviour from
 * before the switch (`core/tests/vectors_people_search.rs`).
 */
import { installEnv } from './env';

type Step = Record<string, unknown> & { op: string };

export async function build() {
  const env = installEnv('people-search-vectors-4458d');
  const tz = process.env.TZ;
  process.env.TZ = 'Europe/Berlin';
  const g = globalThis as unknown as { fetch: unknown };
  const realFetch = g.fetch;
  let targets: unknown = null;
  g.fetch = async () => ({ ok: true, status: 200, json: async () => targets });
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const S = await import('../../../src/app/lib/menschen-search');
    const GT = await import('../../../src/app/lib/signal/guardian-targets');
    const PI = await import('../../../src/app/lib/person-identity');
    const CH = await import('../../../src/app/lib/chats');
    const CL = await import('../../../src/app/lib/calls');
    const HI = await import('../../../src/app/lib/identities/hidden-identities');
    const CF = await import('../../../src/app/lib/clock-format');
    localStorage.clear();
    const win = (globalThis as unknown as { window: Record<string, unknown> }).window;
    win.dispatchEvent = () => true;
    if (typeof (globalThis as unknown as { CustomEvent?: unknown }).CustomEvent !== 'function') (globalThis as unknown as { CustomEvent: unknown }).CustomEvent = class { type: string; constructor(t: string) { this.type = t; } };

    const steps: Array<{ step: Step; run: () => unknown }> = [];
    const st = (step: Step, run: () => unknown) => steps.push({ step, run });
    const raw = (key: string, value: unknown) => st({ op: 'raw', key, value: value === null ? null : typeof value === 'string' ? value : JSON.stringify(value) }, () => {
      if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, typeof value === 'string' ? value : JSON.stringify(value));
    });
    const family = (contact: string, ids: string[]) => st({ op: 'family', contact, targets: ids }, async () => {
      targets = { targets: ids };
      return GT.resolveGuardianTargets('ME', null as never, contact, {});
    });

    const entry = (id: string, kind: string, name: unknown) => ({ id, kind, avatar: '', name, unreadCount: 0, missedCallCount: 0, lastCallAt: 0 });
    const ENTRIES = [entry('A1', 'person', 'Anna Müller'), entry('B1', 'person', 'Bernd Groß'), entry('C1', 'person', 'ÇAĞLA ΣΟΦΊΑ'), entry('G1', 'group', 'Familie Weiß'),
      entry('S1', 'space', 'Schule am See'), entry('X1', 'person', 'Xaver')];
    const search = (label: string, query: string, entries: unknown[] = ENTRIES) => st({ op: 'search', label, query, entries }, () => S.searchMenschen(query, entries as never));

    const msg = (id: string, text: unknown, ts: string, extra: Record<string, unknown> = {}) => ({ id, text, sender: 'them', timestamp: ts, ...extra });
    const chat = (id: string, name: string, roomId: string, isGroup = false, extra: Record<string, unknown> = {}) => ({ id, name, avatarUrl: `av-${id}`, isGroup, lastMessage: '', time: '', sortKey: 0, unreadCount: 0, roomId, ...extra });

    // ── The stores ──
    raw('aregoland_identities', [{ id: 'IDHIDDEN1', deviceIds: [], nickname: 'Geheim', hidden: true }, { id: 'IDOPEN01', deviceIds: [], nickname: 'Offen' }]);
    raw('aregoland_chats', [
      chat('A1', 'Anna Müller', 'A1:ME'),
      chat('A2', 'Anna (Laptop)', 'A2:ME'),
      chat('B1', 'Bernd Groß', 'B1:ME'),
      chat('G1', 'Familie Weiß', 'group-G1', true),
      chat('G9', 'Fremde Gruppe', 'group-G9', true),
      chat('Z1', 'Zora', 'Z1:ME'),
      chat('A1@IDHIDDEN1', 'Anna geheim', 'A1:IDH', false, { identityId: 'IDHIDDEN1' }),
      chat('C1', 'Çağla', 'nocolon'),
      chat('X1', 'Xaver', ''),
    ]);
    raw('aregoland_msg_A1:ME', [msg('m1', 'Treffen wir uns am See?', '2026-11-10T10:00:00.000Z'), msg('m2', 'GROSSES Fest', '2026-11-11T10:00:00.000Z', { sender: 'me' }),
      msg('m3', 'foto am see', '2026-11-12T10:00:00.000Z', { type: 'image' }), msg('m4', '', '2026-11-12T11:00:00.000Z'), msg('m5', 'see you', 'kaputt'), msg('m6', 'am see, text', '2026-11-09T10:00:00.000Z', { type: 'text' })]);
    raw('aregoland_msg_A2:ME', [msg('n1', 'Vom Laptop: See', '2026-11-13T09:00:00.000Z')]);
    raw('aregoland_msg_B1:ME', 'kaputt');
    raw('aregoland_msg_group-G1', [msg('g1', 'Familienfest am SEE', '2026-11-08T10:00:00.000Z'), msg('g2', 'ΣΟΦΊΑ kommt', '2026-11-08T11:00:00.000Z')]);
    raw('aregoland_msg_group-G9', [msg('x1', 'see, fremd', '2026-11-14T10:00:00.000Z')]);
    raw('aregoland_msg_Z1:ME', [msg('z1', 'see bei zora', '2026-11-14T10:00:00.000Z')]);
    raw('aregoland_msg_A1:IDH', [msg('h1', 'see geheim', '2026-11-14T10:00:00.000Z')]);
    raw('aregoland_msg_nocolon', [msg('c1', 'see ohne Doppelpunkt', '2026-11-14T10:00:00.000Z')]);
    raw('aregoland_spaces', [{ id: 'S1', name: 'Schule am See', channels: [{ id: 'ch-a' }], rooms: [{ channels: [{ id: 'ch-b' }] }] },
      { id: 'S2', name: 'Fremdes Haus', channels: [{ id: 'ch-x' }] }, { id: 'S3', name: 'Altes Haus', subrooms: [{ channels: [{ id: 'ch-old' }] }] }]);
    raw('aregoland_space_chats', { 'ch-a': [{ id: 's1', channelId: 'ch-a', authorName: 'Lehrerin', text: 'Ausflug zum See', timestamp: '2026-11-10T12:00:00.000Z' },
      { id: 's2', channelId: 'ch-a', authorName: 'Lehrerin', text: 'Bild vom See', timestamp: '2026-11-10T13:00:00.000Z', type: 'image' }],
      'ch-b': [{ id: 's3', channelId: 'ch-b', authorName: 'Eltern', text: 'see you', timestamp: '2026-11-15T12:00:00.000Z' }], 'ch-x': [{ id: 's4', channelId: 'ch-x', authorName: 'X', text: 'see', timestamp: '2026-11-15T12:00:00.000Z' }],
      'ch-old': [{ id: 's5', channelId: 'ch-old', authorName: 'Alt', text: 'see alt', timestamp: '2026-11-15T12:00:00.000Z' }], 'ch-none': 'kaputt' });
    const call = (id: string, contactId: string, contactName: unknown, ts: number, callType: string, direction: string, durationSeconds?: number) => ({ id, contactId, contactName, timestamp: ts, callType, direction, ...(durationSeconds === undefined ? {} : { durationSeconds }) });
    raw('aregoland_call_log', [
      call('c1', 'A1', 'Anna Müller', Date.UTC(2026, 10, 10, 8, 5), 'audio', 'incoming', 83),
      call('c2', 'A2', 'Anna Laptop', Date.UTC(2026, 10, 11, 19, 30), 'video', 'outgoing', 23),
      call('c3', 'B1', 'Bernd Groß', Date.UTC(2026, 10, 12, 7, 0), 'audio', 'missed'),
      call('c4', 'Z1', 'Zora', Date.UTC(2026, 10, 12, 7, 0), 'video', 'missed'),
      call('c5', 'A1@IDHIDDEN1', 'Anna geheim', Date.UTC(2026, 10, 12, 7, 0), 'audio', 'incoming'),
      call('c6', 'X1', 'Xaver', Date.UTC(2026, 0, 2, 23, 59), 'audio', 'outgoing', 600),
      { id: 'bad', contactId: 'A1', timestamp: 'x', callType: 'audio', direction: 'incoming' },
    ]);
    raw('aregoland_blocked', ['X1']);
    family('A1', ['A2']);

    // ── The searches ──
    for (const q of ['', '   ', 'see', ' SEE ', 'anna', 'ANNA MÜLLER', 'müller', 'gross', 'groß', 'ß', 'çağla', 'σοφία', 'ΣΟΦΊΑ', 'weiß', 'familie', 'schule', 'fest',
      'audio', 'video', 'verpasst', 'missed', 'ausgehend', 'outgoing', 'eingehend', 'incoming', '1:23 min', '23s', '10:00 min', '10.11.2026', '11/10/2026', '09:05 am', '09:05', '2026', 'zora', 'xaver', 'geheim', 'zq9x']) {
      search(`q ${JSON.stringify(q)}`, q);
    }
    search('only Anna visible', 'see', [ENTRIES[0]]);
    search('only the house visible', 'see', [ENTRIES[4]]);
    search('Anna as A2 in the list', 'see', [entry('A2', 'person', 'Anna Laptop'), ENTRIES[3]]);
    search('nothing visible', 'see', []);
    family('Z1', ['Z9']);
    search('Zora folded with a device not in the list', 'zora', [entry('Z9', 'person', 'Zora Phone')]);
    raw('aregoland_blocked', null);
    search('Xaver no longer blocked', 'xaver');
    raw('aregoland_identities', null);
    search('no hidden identity', 'geheim', [...ENTRIES, entry('A1@IDHIDDEN1', 'person', 'Anna geheim')]);
    raw('aregoland_space_chats', '[1,2]');
    search('house chats are a list', 'see');
    raw('aregoland_space_chats', 'kaputt');
    raw('aregoland_spaces', '{}');
    search('broken house stores', 'see');
    raw('aregoland_call_log', null);
    raw('aregoland_chats', null);
    search('empty stores', 'see');
    st({ op: 'total', label: 'counts' }, () => S.totalHits({ people: [1], rooms: [1, 2], messages: [], calls: [1, 2, 3] } as never));

    const out: unknown[] = [];
    for (const { step, run } of steps) {
      if (step.op === 'search') {
        // What the adapter hands the core: the proven index's inputs, which chats and calls are hidden, each call's date and time as the list prints it.
        const chats = CH.loadPersistedChats();
        const calls = CL.loadCallLog();
        step.in = {
          persons: PI.foldWire(PI.gatherPersonInputs()),
          hiddenChats: Array.isArray(chats) ? chats.map((c, i) => (HI.isHiddenConversation(c) ? i : -1)).filter((i) => i >= 0) : [],
          calls: calls.map((c) => ({ hidden: HI.isHiddenConversation({ id: c.contactId }), when: (() => { const d = new Date(c.timestamp); return `${CF.formatDate(d, { day: '2-digit', month: '2-digit', year: 'numeric' })} ${CF.formatClock(d)}`; })() })),
        };
      }
      let ret: unknown = null;
      let error: string | null = null;
      try { ret = (await run()) ?? null; } catch (e) { error = `threw ${String((e as Error)?.message ?? e).slice(0, 80)}`; }
      out.push({ ...step, error, ret });
    }
    localStorage.clear();
    GT.clearServerVerbuende();
    return { about: 'Menschen search: people and rooms by name, chat and house messages, the call log (cover 4458, 4458d)', steps: out };
  } finally {
    g.fetch = realFetch;
    if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ op: string; label?: string; error: string | null; ret: { messages?: unknown[]; calls?: unknown[] } | null }>;
  if (steps.some((s) => s.error)) problems.push(`people-search: a step threw (${steps.find((s) => s.error)?.label})`);
  if (!steps.some((s) => s.op === 'search' && (s.ret?.messages?.length ?? 0) > 2)) problems.push('people-search: no search found messages');
  if (!steps.some((s) => s.op === 'search' && (s.ret?.calls?.length ?? 0) > 0)) problems.push('people-search: no search found calls');
  return problems;
}
