/**
 * Menschen list order vectors (cover 4458, piece 4458ac; card 4 Menschen
 * list, tabs 1021, 2943 K LOW 9, 2758, 4938n, 539a): written by the web app's
 * own code before these rules ran on the core —
 *
 *   * the tab orders (`sortByMode` of `menschen-tabs.ts`): „activity" —
 *     missed calls or unread first, then the newest activity, then the name;
 *     „calls" — never called last (by name), else the newest call; „az" and
 *     „za" — by name; the name compared by the platform's collation;
 *   * a new own tab's defaults (`newUserTab`);
 *   * a child's contact-scan Bitte as a row (`guardianBitteEntry`);
 *   * the list's row name fallback and the 539a guard (`buildMenschenEntries`
 *     of `menschen.ts`): a preview that looks like an internal control packet
 *     is emptied, the row stays.
 *
 * Each step records what the adapter hands the core (`in`: the names' order
 * as the platform's collation gives it, which previews look like control
 * packets). Entries are fixed; the clock stands, `Math.random` is seeded. The
 * committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_people_list_order.rs`).
 */
import { T0, type Scenario, type Step, j, play, text, withRig } from './people';

const e = (name: string, over: Record<string, unknown> = {}) => ({ id: `id-${name}`, kind: 'person', avatar: '', name, unreadCount: 0, missedCallCount: 0, lastCallAt: 0, ...over });
const at = (m: number) => ({ type: 'message', timestamp: T0 + m * 60_000 });
const ENTRIES = [
  e('Zora', { lastActivity: at(5) }),
  e('anna', { unreadCount: 2, lastActivity: at(1) }),
  e('Ärger', { lastActivity: at(5), lastCallAt: T0 }),
  e('Bernd', { missedCallCount: 1, lastActivity: at(3), lastCallAt: T0 + 7 }),
  e('Çağla', { lastCallAt: T0 + 7 }),
  e('anna', { id: 'id-anna-2', lastActivity: at(1) }),
  e('Émile'),
  e('Anna', { lastCallAt: T0 - 1 }),
  e('Ölzweig', { unreadCount: 1, lastActivity: { type: 'call', timestamp: T0 + 9 } }),
  e('zz', { lastActivity: { type: 'message' } }),
  e('10 Leute', { lastActivity: at(-2) }),
  e('2 Leute', { lastActivity: at(-2) }),
];

const SCENARIOS: Scenario[] = [
  {
    name: 'order',
    steps: [
      ...['activity', 'calls', 'az', 'za', 'nope'].map((mode) => ({ op: 'sort', mode, entries: j(ENTRIES) })),
      { op: 'sort', mode: 'activity', entries: '[]' },
      { op: 'sort', mode: 'az', entries: j([e('b'), e('a'), e('B'), e('A'), e('ä'), e('a')]) },
      { op: 'sortMenschen', entries: j(ENTRIES) },
    ],
  },
  {
    name: 'rows',
    steps: [
      { op: 'newTab', label: 'Familie' },
      { op: 'newTab', label: '' },
      { op: 'bitte', b: j({ deviceId: 'c3c3c3c3c3c3', displayName: 'Kind', askedAt: T0 - 5 }) },
      { op: 'bitte', b: j({ deviceId: 'd4d4d4d4d4d4', displayName: '', askedAt: T0 }) },
      { op: 'raw', key: 'aregoland_chats', value: j([
        { id: 'A1', name: 'Anna', avatarUrl: '', isGroup: false, lastMessage: '{"_t":"device_roster","x":1}', time: '10:00', sortKey: T0 - 1000, unreadCount: 0, roomId: 'A1:ME' },
        { id: 'B1', name: 'Bernd', avatarUrl: '', isGroup: false, lastMessage: 'Hallo {"_t":"nope"}', time: '10:01', sortKey: T0 - 900, unreadCount: 1, roomId: 'B1:ME' },
        { id: 'C1', name: 'Clara', avatarUrl: '', isGroup: false, lastMessage: '{"_t": "calendar_rsvp"}', time: '10:02', sortKey: T0 - 800, unreadCount: 0, roomId: 'C1:ME' },
        { id: 'G1', name: 'Gruppe', avatarUrl: '', isGroup: true, lastMessage: 'ok', time: '10:03', sortKey: T0 - 700, unreadCount: 0, roomId: 'group-G1' },
      ]) },
      { op: 'build' },
    ],
  },
];

export async function build() {
  return withRig('people-list-order-vectors-4458ac', [], async (rig) => {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const tabs = await import('../../../src/app/lib/menschen-tabs');
    const menschen = await import('../../../src/app/lib/menschen');
    const ctl = await import('../../../src/app/lib/internal-control-types');
    const helpers = await import('../../../src/app/lib/app-helpers');
    const hidden = await import('../../../src/app/lib/identities/hidden-identities');
    const i18n = (await import('../../../src/i18n/i18n')).default;
    const scenarios = await play(rig, SCENARIOS, (step: Step) => {
      if (step.op === 'raw') { localStorage.setItem(step.key as string, step.value as string); return true; }
      return false;
    }, async (step: Step) => {
      localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: 'ME', displayName: 'Ich', publicKeyJwk: { kty: 'EC' } }));
      let ret: unknown;
      let facts: unknown;
      switch (step.op) {
        case 'sort':
        case 'sortMenschen': {
          const list = JSON.parse(step.entries as string) as { name: string }[];
          // The platform's collation over the names, as the adapter hands it in.
          facts = { collated: [...list.map((x) => x.name)].sort((a, b) => a.localeCompare(b)) };
          ret = step.op === 'sort' ? tabs.sortByMode(list as never, step.mode as never) : menschen.sortMenschenEntries(list as never);
          ret = ret === undefined ? undefined : (ret as { id: string }[]).map((x) => list.indexOf(x as never));
          break;
        }
        case 'newTab': ret = tabs.newUserTab(step.label as string); break;
        case 'bitte': {
          const b = JSON.parse(step.b as string) as { deviceId: string; displayName: string };
          facts = { name: helpers.resolvePeerLabel(b.deviceId, b.displayName) };
          ret = menschen.guardianBitteEntry(b as never);
          break;
        }
        case 'build': {
          // The rows before the guard, the names the list asks for, which previews look like control packets.
          const names: Record<string, [string, string]> = {};
          const pre = menschen.buildMenschenFrom(menschen.gatherMenschen(), {
            name: (id: string) => { const n = helpers.resolveSenderDisplayName(id); names[id] = [n, helpers.resolvePeerLabel(id)]; return n === i18n.t('menschen.unknownLabel') ? helpers.resolvePeerLabel(id) : n; },
            requestName: helpers.resolveContactRequestName,
            sharePreview: (name: string) => i18n.t('menschen.contactSharePreview', { name }),
            hidden: (id: string) => hidden.isHiddenConversation({ id }),
          });
          facts = { pre: JSON.stringify(pre), names, unknown: i18n.t('menschen.unknownLabel'), control: pre.map((x) => ctl.looksLikeInternalControlText(x.lastActivity?.preview)) };
          ret = menschen.buildMenschenEntries();
          break;
        }
        default: throw new Error(`people vectors: no op ${step.op}`);
      }
      return { ...(facts ? { in: facts } : {}), ret: text(ret) };
    });
    return { about: 'the Menschen list order, a new tab, the guardian Bitte row, the row name and the 539a preview guard (card 4; cover 4458 piece ac)', scenarios };
  });
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const steps = doc.scenarios.flatMap((s) => s.steps as Array<Record<string, unknown>>);
  return steps.some((s) => s.op === 'sort' && s.mode === 'activity' && typeof s.ret === 'string' && (s.ret as string).startsWith('[3,')) ? [] : ['people-list-order: activity does not put the missed call first'];
}
