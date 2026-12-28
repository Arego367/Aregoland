import { scenarioOf } from '@/app/lib/testmode/scenarios';
import i18n from '@/i18n/i18n';
import { newNonce } from '@/app/lib/testmode/peer';
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { probeRoot } from '@/app/lib/testmode/probe-root';
import { EntityManagerRow, ROW_DELETE_KEY } from '@/app/components/EntityManagerSheet';
import { openDialogs } from '@/app/lib/testmode/scenario-shared';

/**
 * 6039 (6.46, 5.43): the two-stage trash of a list row says what it does.
 * Renders the real `EntityManagerRow` in this device's bundle, once with the
 * word the house member row carries (`ROW_DELETE_KEY.remove`) and once with
 * the word of a row that destroys its entry (`ROW_DELETE_KEY.delete`, cookbook
 * and house dates), and walks the trash: the bin is named by the word, stage
 * 1's red button carries it, stage 2 reads „Ja, entfernen" / „Ja, löschen",
 * and only that tap runs the removal, once. `missing`: a row without
 * `onDelete` shows no bin. Pure: a made-up row off-screen, nothing of the
 * person's is read, stored or sent; the dialog stands for a moment only.
 */
export default scenarioOf({
  id: 'house.member-remove-label',
  texts: {
    title: 'Mülleimer einer Listenzeile sagt, was er tut',
    steps: {
      remove: 'Mitglied: „Entfernen“, dann „Ja, entfernen“',
      delete: 'Eintrag: „Löschen“, dann „Ja, löschen“',
      missing: 'Ohne Entfernen kein Mülleimer',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    const settle = () => new Promise((r) => setTimeout(r, 80));
    const dialogButton = (text: string): HTMLButtonElement | undefined => {
      for (const d of openDialogs()) {
        const hit = Array.from(d.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent?.trim() === text);
        if (hit) return hit;
      }
      return undefined;
    };
    const walk = async (key: string, yes: string) => {
      const word = i18n.t(key);
      if (word === key) throw new Error(`kein Text für ${key}`);
      const { host, root, done } = probeRoot(ctx.signal, 'position:fixed;left:-10000px;top:0;width:360px;');
      let removedCount = 0;
      // read through a function: the closure's count is not narrowed by the checks before it
      const removed = (): number => removedCount;
      try {
        flushSync(() => root.render(createElement(EntityManagerRow, {
          entryId: `testlauf-zeile:${key}:${newNonce()}`,
          preview: createElement('span', null, 'Prüf-Zeile'),
          expandedContent: createElement('p', null, 'Prüf-Inhalt'),
          onDelete: () => { removedCount += 1; },
          deleteTitle: 'Prüf-Zeile?',
          deleteFinal: 'Prüf-Satz.',
          deleteLabel: word,
        })));
        const bin = host.querySelector<HTMLButtonElement>(`button[aria-label="${word}"]`);
        if (!bin) throw new Error(`der Mülleimer heißt nicht „${word}"`);
        bin.click();
        await settle();
        const first = dialogButton(word);
        if (!first) throw new Error(`Stufe 1 zeigt keinen Knopf „${word}"`);
        if (removed() !== 0) throw new Error('schon der Mülleimer hat entfernt');
        first.click();
        await settle();
        const second = dialogButton(yes);
        if (!second) throw new Error(`Stufe 2 zeigt keinen Knopf „${yes}"`);
        if (removed() !== 0) throw new Error('schon Stufe 1 hat entfernt');
        second.click();
        await settle();
        if (removed() !== 1) throw new Error(`„${yes}" lief ${removed()}-mal statt einmal`);
      } finally {
        done();
      }
    };
    await ctx.step('remove', () => walk(ROW_DELETE_KEY.remove, 'Ja, entfernen'));
    await ctx.step('delete', () => walk(ROW_DELETE_KEY.delete, 'Ja, löschen'));
    await ctx.step('missing', async () => {
      const { host, root, done } = probeRoot(ctx.signal, 'position:fixed;left:-10000px;top:0;width:360px;');
      try {
        flushSync(() => root.render(createElement(EntityManagerRow, {
          entryId: `testlauf-zeile:ohne:${newNonce()}`,
          preview: createElement('span', null, 'Prüf-Zeile'),
          expandedContent: createElement('p', null, 'Prüf-Inhalt'),
          deleteLabel: i18n.t(ROW_DELETE_KEY.delete),
        })));
        if (host.querySelector(`button[aria-label="${i18n.t(ROW_DELETE_KEY.delete)}"]`)) throw new Error('eine Zeile ohne Entfernen zeigt einen Mülleimer');
      } finally {
        done();
      }
    });
  },
});
