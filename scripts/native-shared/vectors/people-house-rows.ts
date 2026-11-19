/**
 * Menschen house rows (cover 4458, piece 4458ab; card 4 Menschen list, 1021h
 * floating rooms, 1021i hidden calling, 873u, 2943ae): the house rows of
 * `src/app/lib/menschen-rooms.ts`, written by the web app's own code before
 * they ran on the core —
 *
 *   * which houses get a row: a stored house with an id, not above my age
 *     level unless I am in it (the Spaces screen's rule, checked before any
 *     message is read), shown in Menschen;
 *   * the unread count: the channels of the house and its rooms (old records:
 *     `subrooms`) summed; nothing counted yet but a channel unseen → 1 (873u);
 *     a muted house → 0;
 *   * the newest message over the house's channels (the first of equal times,
 *     unreadable times skipped) and its preview words (image, voice, file, or
 *     „Author: text");
 *   * the row's fields (colour, text colour, the newest message's channel);
 *   * the members whose call buttons hide (a house with „Anrufe verbergen").
 *
 * Each step records what the adapter hands the core from other cards (`in`:
 * the age-level verdict, the unseen count and the text colour per house, the
 * preview words). The committed file is the web app's behaviour from before
 * the switch (`core/tests/vectors_people_house_rows.rs`).
 */
import { T0, type Scenario, type Step, j, play, text, withRig } from './people';

const ME = 'a1a1a1a1a1a1a1a1a1a1a1a1';
const iso = (m: number) => new Date(T0 + m * 60_000).toISOString();
const msg = (id: string, ch: string, m: number | string, over: Record<string, unknown> = {}) => ({ id, channelId: ch, authorName: 'Anna', text: `t ${id}`, timestamp: typeof m === 'number' ? iso(m) : m, ...over });

const SPACES = [
  { id: 'S1', name: 'Garten', color: '#22aa66', channels: [{ id: 'c1', unreadCount: 2 }, { id: 'c2' }], rooms: [{ channels: [{ id: 'r1', unreadCount: 3 }] }], members: [{ deviceId: 'm1' }, { deviceId: '' }, { deviceId: 'm2' }] },
  { id: 'S2', name: 'Verborgen', channels: [{ id: 'd1', unreadCount: 5 }] },
  { id: 'S3', name: 'Stumm', channels: [{ id: 'e1', unreadCount: 4 }], members: [] },
  { id: 'S4', name: 'Alt', subrooms: [{ channels: [{ id: 'f1', lastMessageTime: iso(5) }] }] },
  { id: 'S5', name: 'Ab 18', fsk: 18, visibility: 'public', channels: [{ id: 'g1', unreadCount: 1 }], members: [{ deviceId: 'zz' }] },
  { id: 'S6', name: 'Leer', channels: [] },
  null,
  { id: 7, name: 'kaputt' },
  { id: 'S8', name: 'Zimmer', rooms: [{ channels: [{ id: 'h1' }] }, {}], subrooms: [{ channels: [{ id: 'never' }] }] },
];
const CHATS = {
  c1: [msg('a', 'c1', 1), msg('b', 'c1', 3, { type: 'image' })],
  c2: [msg('c', 'c2', 3, { type: 'audio' }), msg('d', 'c2', 'kaputt')],
  r1: [msg('e', 'r1', 2, { type: 'file' })],
  d1: [msg('f', 'd1', 9)],
  e1: [msg('g', 'e1', 4, { authorName: '', text: undefined })],
  f1: [msg('h', 'f1', '2026-10-21')],
  g1: [msg('i', 'g1', 10)],
  h1: [msg('k', 'h1', 6, { text: 7 }), msg('l', 'h1', 6, { authorName: 'Ben' })],
  never: [msg('n', 'never', 99)],
};

const SCENARIOS: Scenario[] = [
  {
    name: 'rows',
    steps: [
      { op: 'raw', key: 'aregoland_fsk', value: j({ verified: true, level: 12 }) },
      { op: 'raw', key: 'aregoland_spaces', value: j(SPACES) },
      { op: 'raw', key: 'aregoland_space_chats', value: j(CHATS) },
      { op: 'rows' },
      ...['S1', 'S3', 'S4', 'S5', 'S6', 'S8'].map((id) => ({ op: 'set', id, patch: j({ showInMenschen: true }) })),
      { op: 'set', id: 'S3', patch: j({ notifications: 'muted' }) },
      { op: 'read', channel: 'f1', upTo: iso(1) },
      { op: 'read', channel: 'h1', upTo: iso(1) },
      { op: 'set', id: 'S1', patch: j({ hideCallButtons: true }) },
      { op: 'set', id: 'S3', patch: j({ hideCallButtons: true }) },
      { op: 'set', id: 'S5', patch: j({ hideCallButtons: true }) },
      { op: 'rows' },
      { op: 'hidden' },
      { op: 'raw', key: 'aregoland_fsk', value: j({ verified: true, level: 18 }) },
      { op: 'rows' },
      { op: 'raw', key: 'aregoland_space_chats', value: 'null' },
      { op: 'rows' },
      { op: 'raw', key: 'aregoland_spaces', value: 'null' },
      { op: 'rows' },
      { op: 'hidden' },
      { op: 'raw', key: 'aregoland_spaces', value: '{"x":1}' },
      { op: 'rows' },
      { op: 'hidden' },
      { op: 'raw', key: 'aregoland_spaces', value: j([{ id: 'S1', members: [{ deviceId: 'm1' }, { deviceId: 'm1' }, {}] }, { id: 'S3', members: [{ deviceId: 'm3' }] }, { id: 'S9', members: [{ deviceId: 'm9' }] }]) },
      { op: 'hidden' },
    ],
  },
];

export async function build() {
  return withRig('people-house-rows-vectors-4458ab', [], async (rig) => {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const rooms = await import('../../../src/app/lib/menschen-rooms');
    const fsk = await import('../../../src/app/lib/space-fsk-rule');
    const unread = await import('../../../src/app/lib/space-chat-unread');
    const domain = await import('../../../src/app/lib/spaces-domain');
    const i18n = (await import('../../../src/i18n/i18n')).default;
    const scenarios = await play(rig, SCENARIOS, (step: Step) => {
      if (step.op === 'raw') { localStorage.setItem(step.key as string, step.value as string); return true; }
      return false;
    }, async (step: Step) => {
      localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: ME, displayName: 'Ich', publicKeyJwk: { kty: 'EC' } }));
      // What the adapter hands the core from other cards and the platform, per stored house.
      let stored: unknown[] = [];
      try { const raw = localStorage.getItem('aregoland_spaces'); stored = raw ? (JSON.parse(raw) ?? []) : []; } catch { stored = []; }
      const houses = Array.isArray(stored) ? stored : [];
      const facts = {
        level: fsk.ownFskLevel(),
        fails: houses.map((s) => (s && typeof (s as { id?: unknown }).id === 'string' ? fsk.storedSpaceFailsOwnFsk(s as never, ME, fsk.ownFskLevel()) : null)),
        unseen: houses.map((s) => {
          if (!s || typeof (s as { id?: unknown }).id !== 'string') return null;
          const sp = s as { channels?: unknown[]; rooms?: { channels?: unknown[] }[]; subrooms?: { channels?: unknown[] }[] };
          return unread.countUnseenChannels([...(sp.channels ?? []), ...(sp.rooms ?? sp.subrooms ?? []).flatMap((r) => r.channels ?? [])] as never);
        }),
        textColor: houses.map((s) => (s && typeof (s as { id?: unknown }).id === 'string' ? domain.loadSpaceTextColor((s as { id: string }).id) ?? null : null)),
        words: { image: i18n.t('chat.messageText.image'), voice: i18n.t('chat.messageText.voice'), file: i18n.t('chat.file.fallbackName') },
      };
      let ret: unknown;
      switch (step.op) {
        case 'rows': ret = rooms.loadFloatingRoomEntries(); break;
        case 'hidden': ret = [...rooms.loadHiddenCallingMemberIds()]; break;
        case 'read': unread.markChannelRead(step.channel as string, step.upTo as string); break;
        case 'set': ret = rooms.setRoomFloatingSettings(step.id as string, JSON.parse(step.patch as string)); break;
        default: throw new Error(`people vectors: no op ${step.op}`);
      }
      return { in: facts, ret: text(ret) };
    });
    return { about: 'the house rows of the Menschen list and the hidden call buttons (card 4, 1021h/1021i/873u/2943ae; cover 4458 piece ab)', scenarios };
  });
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const steps = doc.scenarios.flatMap((s) => s.steps as Array<Record<string, unknown>>);
  const problems: string[] = [];
  if (!steps.some((s) => s.op === 'rows' && typeof s.ret === 'string' && (s.ret as string).includes('"kind":"room"'))) problems.push('people-house-rows: no house row');
  return problems;
}
