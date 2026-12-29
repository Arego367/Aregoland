import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { TESTHAUS_NAME } from '@/app/lib/testmode/roles-api';
import { isSpaceDead } from '@/app/lib/space-death';
import { loadSpaces } from '@/app/lib/spaces-domain';
import i18n from '@/i18n/i18n';

/**
 * 7196 (card 0.91 „The way back between screens"): the settings opened in a
 * house and left again change nothing about the way back. Walked on the real
 * screens in the standing Testhaus, with the taps a person makes:
 *  - `free`: no call runs here and none comes in between;
 *  - `tab`: list → house → „Mitglieder" → settings; back leads to „Mitglieder",
 *    the house page, the list, the start page — one each;
 *  - `left`: a house already left for the list is not opened again;
 *  - `channel`: an open channel stands open again, back closes it;
 *  - `link`: a house page opened by a link from outside still leads out at once.
 * Only screens change; nothing is stored in the house or sent.
 */
const LOOK_MS = 15_000;

export default scenarioOf({
  id: 'house.way-back',
  texts: {
    title: 'Zurück aus den Einstellungen überspringt keine Haus-Seite',
    steps: {
      free: 'Kein Anruf läuft',
      tab: 'Zurück führt zu „Mitglieder“, Haus, Haus-Liste und Startseite',
      left: 'Ein verlassenes Haus geht nicht wieder auf',
      channel: 'Der offene Kanal steht nach den Einstellungen wieder da',
      link: 'Ein von außen geöffnetes Haus führt gleich wieder hinaus',
    },
  },
  timeoutMs: 420_000,
  async run(ctx) {
    const steps = ['free', 'tab', 'left', 'channel', 'link'];
    const { way } = getTestBridge();
    const house = loadSpaces().find((s) => s.name === TESTHAUS_NAME && !isSpaceDead(s.id));
    if (!house) {
      for (const step of steps) ctx.skip(step, 'no Testhaus on this device yet — house.testhaus takes it in');
      return;
    }
    const { withoutCalls } = await import('@/app/lib/testmode/no-call');
    /** Where the app stands: the start page, the settings, the list, or a page of the house. */
    const now = () => {
      const screen = way!.screen();
      if (screen !== 'spaces') return screen;
      const at = way!.house();
      return at ? `${at.tab}${at.channelId ? '+channel' : ''}` : 'list';
    };
    /** The place the walk last reached. */
    let at = '';
    const until = async (want: string, after: string) => {
      const end = Date.now() + LOOK_MS;
      while (now() !== want) {
        ctx.signal.throwIfAborted();
        if (Date.now() > end) throw new Error(`${after}: die App steht auf „${now()}“ statt „${want}“`);
        await new Promise((r) => setTimeout(r, 100));
      }
      at = want;
      await new Promise((r) => setTimeout(r, 300));
    };
    const shown = (el: Element) => el.getClientRects().length > 0;
    const root = () => document.getElementById('root') ?? document.body;
    /** Taps the button that starts with these words, as soon as it stands there. */
    const tap = async (words: string, want: string) => {
      const find = () => [...root().querySelectorAll<HTMLButtonElement>('button')]
        .filter((b) => shown(b) && !b.closest('header') && !b.hasAttribute('aria-label') && b.innerText.replace(/\s+/g, ' ').includes(words)).pop();
      const end = Date.now() + LOOK_MS;
      while (!find()) {
        ctx.signal.throwIfAborted();
        if (Date.now() > end) throw new Error(`kein Knopf „${words}“ auf „${now()}“`);
        await new Promise((r) => setTimeout(r, 100));
      }
      find()!.click();
      await until(want, `„${words}“ angetippt`);
    };
    /** The back arrow of the page on top: the last one shown (on a wide window the right column's). */
    const back = async (want: string) => {
      const from = at;
      const find = () => [...root().querySelectorAll<HTMLElement>('header [data-device-back]')].filter(shown).pop();
      const end = Date.now() + LOOK_MS;
      while (!find()) {
        ctx.signal.throwIfAborted();
        if (Date.now() > end) throw new Error(`kein Zurück-Pfeil auf „${now()}“`);
        await new Promise((r) => setTimeout(r, 100));
      }
      // The page is up now; what it noted while it was still loading may have been the visit before.
      await until(from, `„${from}“ geladen`);
      find()?.click();
      await until(want, `Zurück von „${from}“`);
    };
    const settings = async () => {
      way!.open('settings');
      await until('settings', 'Einstellungen geöffnet');
    };
    const list = async () => {
      way!.open('dashboard');
      await until('dashboard', 'Startseite geöffnet');
      way!.open('spaces');
      await until('list', 'Haus geöffnet');
    };
    try {
      await withoutCalls(ctx.signal, async () => {
        await ctx.step('free', async () => {
          if (!way) throw new Error('diese App bietet den Weg durch ihre Seiten nicht an');
        });
        await ctx.step('tab', async () => {
          await list();
          await tap(house.name, 'overview');
          await tap(i18n.t('spaces.tab_members'), 'members');
          await settings();
          await back('members');
          await back('overview');
          await back('list');
          await back('dashboard');
        });
        await ctx.step('left', async () => {
          await list();
          await tap(house.name, 'overview');
          await back('list');
          await settings();
          await back('list');
          await back('dashboard');
        });
        await ctx.step('channel', async () => {
          const channel = house.channels.find((c) => c.isGlobal) ?? house.channels[0];
          if (!channel) throw new Error('das Testhaus hat keinen Kanal');
          await list();
          await tap(house.name, 'overview');
          await tap(i18n.t('spaces.tab_chats'), 'chats');
          await tap(channel.name, 'chats+channel');
          await settings();
          await back('chats+channel');
          await back('chats');
          await back('overview');
        });
        await ctx.step('link', async () => {
          way!.open('dashboard');
          await until('dashboard', 'Startseite geöffnet');
          way!.link(house.id, 'members');
          await until('members', 'Haus-Link geöffnet');
          await settings();
          await back('members');
          await back('dashboard');
        });
      });
    } finally {
      way?.open('dashboard');
    }
  },
});
