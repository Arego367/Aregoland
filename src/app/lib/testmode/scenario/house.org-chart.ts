import i18n from '@/i18n/i18n';
import { loadSpaces, saveSpaces, type Room, type Space } from '@/app/lib/spaces-domain';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { dropMadeUpHouse, layMadeUpHouse, NOBODY } from '@/app/lib/testmode/made-up-house';
import { scenarioOf } from '@/app/lib/testmode/scenarios';

/**
 * 7167ag (cards 6.70, 6.68): the „Organigramm" of a house on the app's real
 * page. The house is made up (made-up-house.ts) and this device is a further
 * device of a member:
 *  - `free`: no call runs here and none comes in between;
 *  - `member`: a plain member sees the rooms open to the house, names only in
 *    the own one, no room kept to others, and nothing below a hidden room;
 *  - `own`: the own chip reads „(du)" on a further device too;
 *  - `fold`: a tap on a room hides what lies below it, another brings it back;
 *  - `admin`: an admin sees every room with its names;
 *  - `assign`: „Mitglied zuweisen" offers whoever is not in the room yet.
 * Nobody is assigned: nothing in the house is changed or sent to a member.
 */
const HOUSE = 'testlauf-organigramm';
const MEMBER = 'testlauf-mitglied';
const OTHER = 'testlauf-andere';
const LOOK_MS = 15_000;

const OPEN = 'Testlauf offen';
const BELOW = 'Testlauf darunter';
const CLOSED = 'Testlauf zu';
const INSIDE = 'Testlauf intern';
const HIDDEN = 'Testlauf verborgen';
const UNDER_HIDDEN = 'Testlauf unter verborgen';

const ROOMS: [name: string, member: string, sight: Room['orgVisibility'], parent?: string][] = [
  [OPEN, MEMBER, 'house_members'], [BELOW, MEMBER, 'house_members', OPEN], [CLOSED, OTHER, 'house_members'],
  [INSIDE, OTHER, 'room_members'], [HIDDEN, OTHER, 'none'], [UNDER_HIDDEN, OTHER, 'house_members', HIDDEN],
];

function lay(me: string, role: string): void {
  layMadeUpHouse({ id: HOUSE, me, owner: MEMBER, role, others: [OTHER] });
  const createdAt = new Date().toISOString();
  const rooms = ROOMS.map(([name, member, orgVisibility, parent]) => ({
    id: name, name, spaceId: HOUSE, memberIds: [member], channels: [], createdAt, orgVisibility, ...(parent ? { parentRoomId: parent } : {}),
  })) as unknown as Room[];
  const named: Record<string, string> = { [MEMBER]: 'Testlauf Ich', [OTHER]: 'Testlauf Andere', [NOBODY]: 'Testlauf Gründer' };
  const laid = saveSpaces(loadSpaces().map((s) => (s.id === HOUSE
    ? { ...s, rooms, members: s.members.map((m) => ({ ...m, displayName: named[m.deviceId] ?? m.displayName })) } as unknown as Space : s)));
  if (!laid) throw new Error('die Räume des Prüf-Hauses ließen sich nicht ablegen');
}

const words = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
const shown = (el: Element) => el.getClientRects().length > 0;
const t = (k: string, o?: Record<string, unknown>) => i18n.t(`spaces.organigram.${k}`, o) as string;

/** A room's button in the chart (its name and its sight), and the card it opens. */
function node(name: string): HTMLButtonElement | undefined {
  return [...document.querySelectorAll<HTMLButtonElement>('#root button[aria-expanded]')]
    .find((b) => shown(b) && [...b.querySelectorAll('div')].some((d) => d.childElementCount === 0 && words(d) === name));
}
const card = (name: string) => words(node(name)?.parentElement);
const button = (at: ParentNode, name: string) => [...at.querySelectorAll<HTMLButtonElement>('button')]
  .find((b) => shown(b) && (words(b) === name || b.getAttribute('aria-label') === name));

export default scenarioOf({
  id: 'house.org-chart',
  texts: {
    title: 'Organigramm zeigt jedem nur, was er sehen darf',
    steps: {
      free: 'Kein Anruf läuft',
      member: 'Ein Mitglied sieht die offenen Räume, keinen verborgenen und nichts darunter',
      own: 'Auf einem weiteren eigenen Gerät steht „(du)“ am eigenen Namen',
      fold: 'Ein Tipp auf einen Raum klappt zu, was darunter liegt, und wieder auf',
      admin: 'Ein Admin sieht jeden Raum mit seinen Mitgliedern',
      assign: '„Mitglied zuweisen“ bietet nur an, wer noch nicht im Raum ist',
    },
  },
  timeoutMs: 330_000,
  async run(ctx) {
    const { way, identity } = getTestBridge();
    const { withoutCalls } = await import('@/app/lib/testmode/no-call');
    const until = async <T>(what: () => string, look: () => T | null | undefined | false): Promise<T> => {
      for (const end = Date.now() + LOOK_MS; ;) {
        const hit = look();
        if (hit) return hit;
        ctx.signal.throwIfAborted();
        if (Date.now() > end) throw new Error(what());
        await new Promise((r) => setTimeout(r, 100));
      }
    };
    const open = async (role: string) => {
      way!.open('dashboard');
      await until(() => `die Startseite geht nicht auf, die App steht auf „${way!.screen()}“`, () => way!.screen() === 'dashboard' && !node(OPEN));
      lay(identity.deviceId, role);
      way!.link(HOUSE, 'organigram');
      await until(() => `das Organigramm geht nicht auf, die App steht auf „${way!.house()?.tab ?? way!.screen()}“`, () => node(OPEN));
    };
    const stand = () => ROOMS.map(([name]) => name).filter((name) => node(name));
    const expect = (want: string[]) => {
      const got = stand();
      if (got.join() !== want.join()) throw new Error(`im Organigramm stehen: ${got.join(', ') || 'keine Räume'} statt ${want.join(', ')}`);
    };
    const has = (name: string, text: string, there: boolean) => {
      if (card(name).includes(text) !== there) throw new Error(`an „${name}“ ${there ? 'fehlt' : 'steht'} „${text}“: ${card(name)}`);
    };
    try {
      await withoutCalls(ctx.signal, async () => {
        await ctx.step('free', async () => {
          if (!way) throw new Error('diese App bietet den Weg durch ihre Seiten nicht an');
        });
        await ctx.step('member', async () => {
          await open('member');
          expect([OPEN, BELOW, CLOSED]);
          has(OPEN, 'Testlauf Ich', true);
          has(OPEN, t('membersHidden'), false);
          has(CLOSED, t('membersHidden'), true);
          has(CLOSED, 'Testlauf Andere', false);
          if (button(document.getElementById('root')!, t('editMode.enable'))) throw new Error('ein Mitglied bekommt „Bearbeiten“ angeboten');
        });
        await ctx.step('own', async () => has(OPEN, `Testlauf Ich(${i18n.t('spaces.you')})`, true));
        await ctx.step('fold', async () => {
          node(OPEN)!.click();
          await until(() => `„${BELOW}“ steht nach dem Zuklappen noch da`, () => !node(BELOW));
          expect([OPEN, CLOSED]);
          node(OPEN)!.click();
          await until(() => `„${BELOW}“ kommt nach dem Aufklappen nicht wieder`, () => node(BELOW));
        });
        await ctx.step('admin', async () => {
          await open('admin');
          expect(ROOMS.map(([name]) => name));
          for (const [name, member] of ROOMS) has(name, member === MEMBER ? 'Testlauf Ich' : 'Testlauf Andere', true);
        });
        await ctx.step('assign', async () => {
          const root = document.getElementById('root')!;
          (await until(() => 'einem Admin fehlt „Bearbeiten“', () => button(root, t('editMode.enable')))).click();
          const label = t('editMode.assignMemberAriaRoom', { room: CLOSED });
          (await until(() => `„${label}“ fehlt`, () => button(root, label))).click();
          const offer = (name: string) => button(document, t('editMode.assignMemberAria', { name, room: CLOSED }));
          await until(() => 'die Auswahl bietet mich nicht an', () => offer('Testlauf Ich'));
          const twice = offer('Testlauf Andere');
          const sheet = offer('Testlauf Ich')!;
          sheet.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
          await until(() => 'die Auswahl geht nicht zu', () => !offer('Testlauf Ich'));
          (await until(() => '„Fertig“ fehlt', () => button(root, t('editMode.disable')))).click();
          if (twice) throw new Error('angeboten wird auch, wer schon im Raum ist');
        });
      });
    } finally {
      way?.open('dashboard');
      await new Promise((r) => setTimeout(r, 500));
      dropMadeUpHouse(HOUSE);
    }
  },
});
