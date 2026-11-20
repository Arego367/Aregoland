/**
 * Person fold and count vectors (cover 4458, piece 4458ae; card 4 4703z
 * „one person, one chat", 3301 H4c identity chats, 2950f): written by the web
 * app's own code before these rules ran on the core —
 *
 *   * folding a person's second chat into the person's room
 *     (`foldPairChatLocal` of `person-chat-fold.ts`): the target row's id (the
 *     peer, or a further identity's chat id), the history merged with the
 *     target's own copy of a message winning, the card updated or laid anew
 *     (a further identity's card with its peer), draft and mute, and the cases
 *     that fold nothing;
 *   * how many PEOPLE a member list is (`countPersons` of
 *     `person-identity.ts`): all my own devices are one, the others by person.
 *
 * Every step records the chat list, both rooms' histories, both drafts and
 * the mute list (zone Europe/Berlin: a row's display time is the local
 * clock's). The committed file is the web app's behaviour from before
 * the switch (`core/tests/vectors_people_fold.rs`).
 */
import { T0, type Scenario, type Step, j, play, text, withRig } from './people';

const ME = 'a1a1a1a1a1a1a1a1a1a1a1a1';
const PC = 'b2b2b2b2b2b2b2b2b2b2b2b2';
const PHONE = 'c3c3c3c3c3c3c3c3c3c3c3c3';
const room = (a: string, b: string) => [a, b].sort().join(':');
const at = (m: number) => new Date(T0 + m * 60_000).toISOString();
const msg = (id: string, m: number, over: Record<string, unknown> = {}) => ({ id, text: id, sender: 'them', timestamp: at(m), at: T0 + m * 60_000, status: 'delivered', type: 'text', ...over });
const chat = (id: string, rm: string, over: Record<string, unknown> = {}) => ({ id, name: 'Aras', avatarUrl: '', isGroup: false, lastMessage: id, time: '10:00', sortKey: T0, unreadCount: 0, roomId: rm, ...over });
const OLD = room(ME, PC);
const TO = room(ME, PHONE);
const KEYS = ['aregoland_chats', 'aregoland_muted_chats', `aregoland_msg_${OLD}`, `aregoland_msg_${TO}`] as const;

const SCENARIOS: Scenario[] = [
  {
    name: 'into-row',
    steps: [
      { op: 'raw', key: `aregoland_msg_${TO}`, value: j([msg('h1', 1), msg('dup', 2, { text: 'there' }), msg('h2', 5)]) },
      { op: 'raw', key: `aregoland_msg_${OLD}`, value: j([msg('p1', 3), msg('dup', 2, { text: 'old' }), msg('p2', 9)]) },
      { op: 'raw', key: 'aregoland_chats', value: j([chat(PHONE, TO, { sortKey: T0 + 5 }), chat(PC, OLD, { sortKey: T0 + 9, unreadCount: 2, lastMessage: 'p2' })]) },
      { op: 'draft', key: `chat:${OLD}`, value: 'halb' },
      { op: 'mute', id: PC },
      { op: 'fold', from: PC, to: TO },
      { op: 'fold', from: PHONE, to: TO },
    ],
  },
  {
    name: 'new-row',
    steps: [
      { op: 'raw', key: `aregoland_msg_${OLD}`, value: j([msg('p1', 3)]) },
      { op: 'raw', key: 'aregoland_chats', value: j([chat(PC, OLD, { unreadCount: 1 })]) },
      { op: 'fold', from: PC, to: TO },
    ],
  },
  {
    name: 'identity-row',
    steps: [
      { op: 'raw', key: `aregoland_msg_${OLD}`, value: j([msg('p1', 3)]) },
      { op: 'raw', key: 'aregoland_chats', value: j([chat(`${PC}@ID1`, OLD, { identityId: 'ID1', peerId: PC })]) },
      { op: 'fold', from: `${PC}@ID1`, to: TO },
    ],
  },
  {
    name: 'nothing',
    steps: [
      { op: 'raw', key: 'aregoland_chats', value: j([chat(PC, OLD), chat('X', ''), chat('Y', `${ME}:${ME}`)]) },
      { op: 'fold', from: 'X', to: TO },
      { op: 'fold', from: 'Y', to: `${ME}:${ME}` },
      { op: 'fold', from: PC, to: `${ME}:${ME}` },
      { op: 'fold', from: PC, to: 'nocolon' },
      { op: 'fold', from: PC, to: OLD },
    ],
  },
  {
    name: 'count',
    steps: [
      { op: 'count', ids: [ME, 'm2', 'a', 'b', 'c', 'a'], own: [ME, 'm2'], map: { a: 'P', b: 'P', c: 'Q' } },
      { op: 'count', ids: [], own: [ME], map: {} },
      { op: 'count', ids: ['a', 'b'], own: [], map: {} },
      { op: 'count', ids: [ME], own: [ME], map: {} },
    ],
  },
];

export async function build() {
  // A row's display time is the local clock's: the zone is fixed, as in the other writers.
  const tz = process.env.TZ;
  process.env.TZ = 'Europe/Berlin';
  try {
    return await buildIn();
  } finally {
    if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz;
  }
}

async function buildIn() {
  return withRig('people-fold-vectors-4458ae', KEYS, async (rig) => {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const fold = await import('../../../src/app/lib/person-chat-fold');
    const ident = await import('../../../src/app/lib/person-identity');
    const chats = await import('../../../src/app/lib/chats');
    const drafts = await import('../../../src/app/lib/drafts');
    const mute = await import('../../../src/app/lib/chat-mute');
    const scenarios = await play(rig, SCENARIOS, (step: Step) => {
      if (step.op === 'raw') { localStorage.setItem(step.key as string, step.value as string); return true; }
      if (step.op === 'draft') { drafts.writeDraft(step.key as string, step.value as string); return true; }
      if (step.op === 'mute') { mute.setChatMuted(step.id as string, true); return true; }
      return false;
    }, async (step: Step) => {
      let ret: unknown;
      switch (step.op) {
        case 'fold': {
          const from = chats.loadPersistedChats().find((c) => c.id === step.from);
          ret = from ? fold.foldPairChatLocal(from, step.to as string, ME) : 'no chat';
          break;
        }
        case 'count': {
          const map = step.map as Record<string, string>;
          ret = ident.countPersons(step.ids as string[], new Set(step.own as string[]), { personIdOf: (id: string) => map[id] ?? id } as never);
          break;
        }
        default: throw new Error(`people vectors: no op ${step.op}`);
      }
      return { ret: text(ret), extra: { drafts: { old: drafts.readDraft(`chat:${OLD}`), to: drafts.readDraft(`chat:${TO}`) } } };
    });
    return { about: 'folding a person\'s second chat into the person\'s room, and counting people (card 4, 4703z/3301/2950f; cover 4458 piece ae)', scenarios };
  });
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const steps = doc.scenarios.flatMap((s) => s.steps as Array<Record<string, unknown>>);
  return steps.some((s) => s.op === 'fold' && s.ret === 'true') ? [] : ['people-fold: nothing folded'];
}
