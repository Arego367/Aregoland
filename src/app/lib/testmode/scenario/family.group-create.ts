import { scenarioOf } from '@/app/lib/testmode/scenarios';
import i18n from '@/i18n/i18n';
import { loadMenschenEntries } from '@/app/lib/menschen';
import { loadPersistedChats } from '@/app/lib/chats';

/**
 * 5092 (card 11 11.4, card 0 0.1.37): creating a group, as read on this
 * device — nothing is created. `menschen`: no group chat of this device
 * stands in the Menschen list (groups live only in Kreis); `words`: the
 * sheet „Neue Gruppe" has its texts; `field`: a text field with the
 * smallest field font (text-xs) reads at least 16 px on a touch screen, so
 * iOS does not zoom in on typing, and keeps its 12 px under a mouse.
 */
export default scenarioOf({
  id: 'family.group-create',
  texts: {
    title: 'Gruppe anlegen: Menschen, Texte, Feldschrift',
    steps: {
      menschen: 'Keine Gruppe steht in der Menschen-Liste',
      words: 'Das Blatt „Neue Gruppe“ hat seine Texte',
      field: 'Ein Eingabefeld zoomt auf dem Touch-Bildschirm nicht',
    },
  },
  timeoutMs: 5_000,
  async run(ctx) {
    await ctx.step('menschen', async () => {
      const groups = new Set(loadPersistedChats().filter((c) => c.isGroup).map((c) => c.id));
      const inList = loadMenschenEntries().filter((e) => groups.has(e.id));
      if (inList.length) throw new Error(`${inList.length} Gruppen stehen in der Menschen-Liste`);
    });
    await ctx.step('words', async () => {
      for (const key of ['kreis.newGroup.title', 'kreis.newGroup.nameLabel', 'kreis.newGroup.membersLabel', 'kreis.newGroup.create']) {
        const text = i18n.t(key, { n: 0 });
        if (!text || text === key) throw new Error(`kein Text für ${key}`);
      }
    });
    await ctx.step('field', async () => {
      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'text-xs';
      input.setAttribute('aria-hidden', 'true');
      input.tabIndex = -1;
      input.style.cssText = 'position:fixed;left:-9999px;top:0;visibility:hidden';
      document.body.appendChild(input);
      try {
        const px = parseFloat(getComputedStyle(input).fontSize);
        const touch = window.matchMedia('(pointer: coarse)').matches;
        if (touch && !(px >= 16)) throw new Error(`ein Eingabefeld schreibt ${px} px auf einem Touch-Bildschirm — iOS zoomt hinein`);
        if (!touch && px >= 16) throw new Error(`ein kleines Eingabefeld schreibt ${px} px mit der Maus — dort bleibt es klein`);
      } finally {
        input.remove();
      }
    });
  },
});
