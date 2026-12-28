import { scenarioOf } from '@/app/lib/testmode/scenarios';
import type { TimeBlock } from '@/app/types';
import { getBlockTypeDef } from '@/app/lib/block-types';
import i18n from '@/i18n/i18n';
import { whenCards } from '@/app/lib/core/app-core';
import { newNonce } from '@/app/lib/testmode/peer';
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { probeRoot } from '@/app/lib/testmode/probe-root';

/**
 * 7073 (card 5 5.10, 5.10.7; card 0 0.1.8, 0.1.124): the bins of the lists
 * „Zeitblöcke" and „Typen verwalten" ask twice in the page's bottom bar.
 * Renders both pages hidden with made-up rows in this device's bundle and
 * walks each: one tap on the bin deletes nothing and the bar asks with the
 * row's name, no dialog; „Löschen" gives stage 2; a double tap on „Löschen"
 * ends on „Abbrechen" and keeps the row; the bin of another row starts again
 * at stage 1 with that name; a row that disappears takes the question along;
 * the pencil of a type gives way to the form's bar; only „Ja, löschen" removes
 * the row, once. What is stored on the device is neither read nor written.
 */
export default scenarioOf({
  id: 'calendar.block-delete',
  texts: {
    title: 'Zeitblock und Typ löschen fragt zweimal',
    steps: {
      block: 'Zeitblock: erst „Ja, löschen“ löscht',
      type: 'Eigener Typ: erst „Ja, löschen“ löscht',
    },
  },
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const { TimeBlockEditor, BlockTypeManager } = await import('@/app/components/TimeBlockEditor');
    const noop = () => {};
    const n = `testlauf-${newNonce()}`;
    const [first, second, third] = ['Prüf-Eins', 'Prüf-Zwei', 'Prüf-Drei'];
    const delWord = i18n.t('common.delete');
    const label = (b: Element) => (b.textContent ?? '').trim();
    const tap = async (el: HTMLElement | undefined, what: string) => {
      if (!el) throw new Error(`kein ${what}`);
      flushSync(() => el.click());
      await new Promise<void>((r) => setTimeout(r, 0));
    };
    /** `draw` renders the page with these rows; `removed` = the names taken out so far. */
    const walk = async (selector: string, addWord: string, draw: (names: string[]) => void, removed: string[], pencil: boolean) => {
      draw([first, second, third]);
      const page = document.querySelector<HTMLElement>(selector);
      if (!page) throw new Error('die Seite steht nicht');
      page.style.visibility = 'hidden';
      const icons = (word: string) => [...page.querySelectorAll<HTMLElement>(`section button[aria-label="${word}"]`)];
      const bins = () => icons(delWord);
      const stage = () => page.querySelector('[data-page-delete-stage]')?.getAttribute('data-page-delete-stage') ?? null;
      const asked = () => page.querySelector('[data-page-delete-stage]')?.textContent ?? '';
      const bar = () => [...page.querySelectorAll<HTMLElement>('[data-page-bar] button')];
      const button = (word: string) => bar().find((b) => label(b) === word);
      const kept = (when: string) => { if (removed.length) throw new Error(`${when} löscht schon „${removed.join('“, „')}“`); };
      const normal = (when: string) => {
        if (stage() !== null) throw new Error(`${when}: die Frage bleibt stehen`);
        if (bar().map(label).join() !== addWord) throw new Error(`${when}: der Balken zeigt „${bar().map(label).join('“, „')}“ statt „${addWord}“`);
      };
      if (bins().length !== 3) throw new Error(`${bins().length} Papierkörbe statt 3`);
      normal('vor dem ersten Tipp');

      await tap(bins()[0], 'Papierkorb');
      kept('ein Tipp auf den Papierkorb');
      if (stage() !== '1' || !asked().includes(`„${first}“`)) throw new Error(`der Balken fragt nicht nach „${first}“ (Stufe ${stage()}: ${asked()})`);
      if (page.querySelector('[role="dialog"], [role="alertdialog"]')) throw new Error('ein Fenster geht auf');
      await tap(button(i18n.t('common.cancel')), '„Abbrechen“ in Stufe 1');
      normal('„Abbrechen“ in Stufe 1');

      // A double tap: the second one meets the button on the same pixels, the last of the bar.
      await tap(bins()[0], 'Papierkorb');
      if (bar().at(-1) !== button(delWord)) throw new Error('„Löschen“ steht nicht unten im Balken');
      await tap(button(delWord), '„Löschen“ in der Frage');
      if (stage() !== '2') throw new Error('keine zweite Stufe');
      kept('„Löschen“ in Stufe 1');
      await tap(bar().at(-1), 'unterster Knopf in Stufe 2');
      kept('ein Doppeltipp auf „Löschen“');
      normal('nach dem Doppeltipp');

      await tap(bins()[0], 'Papierkorb');
      await tap(button(delWord), '„Löschen“ in der Frage');
      await tap(bins()[1], 'zweiter Papierkorb');
      if (stage() !== '1' || !asked().includes(`„${second}“`)) throw new Error(`ein anderer Papierkorb fragt nicht neu nach „${second}“ (Stufe ${stage()}: ${asked()})`);
      draw([first, third]);
      normal('die Zeile ist inzwischen weg');
      draw([first, second, third]);
      normal('die Zeile ist wieder da');

      if (pencil) {
        await tap(bins()[0], 'Papierkorb');
        await tap(icons(i18n.t('common.edit')).at(-1), 'Stift');
        if (stage() !== null || !button(i18n.t('common.save'))) throw new Error('beim Stift steht nicht der Balken des Formulars');
        await tap(button(i18n.t('common.cancel')), '„Abbrechen“ im Formular');
        normal('zurück aus dem Formular');
      }

      kept('vor der letzten Frage');
      await tap(bins()[1], 'zweiter Papierkorb');
      await tap(button(delWord), '„Löschen“ in der Frage');
      await tap(button(i18n.t('common.confirmYesDelete')), '„Ja, löschen“');
      if (removed.join() !== second) throw new Error(`gelöscht wurde „${removed.join('“, „')}“ statt „${second}“`);
      normal('nach „Ja, löschen“');
      if (bins().length !== 2) throw new Error('die gelöschte Zeile steht noch da');
    };
    await ctx.step('block', async () => {
      const { root, done } = probeRoot(ctx.signal);
      const removed: string[] = [];
      let shown: string[] = [];
      const draw = (names: string[]) => {
        shown = names;
        const blocks = names.map((name, i): TimeBlock => ({
          id: `${n}-${name}`, name, daysOfWeek: [0], startTime: '09:00', endTime: '12:00', isInterruptible: false, priority: i,
        }));
        flushSync(() => root.render(createElement(TimeBlockEditor, {
          blocks, onClose: noop,
          onSave: (next: TimeBlock[]) => {
            const left = next.map((b) => b.name);
            removed.push(...shown.filter((x) => !left.includes(x)));
            draw(left);
          },
        })));
      };
      try {
        await walk('[data-time-block-page]', i18n.t('calendar.addTimeBlock'), draw, removed, false);
      } finally { done(); }
    });
    await ctx.step('type', async () => {
      const { root, done } = probeRoot(ctx.signal);
      const removed: string[] = [];
      let shown: string[] = [];
      const header = { onOpenProfile: noop, onOpenQRCode: noop, onOpenSettings: noop };
      const draw = (names: string[]) => {
        shown = names;
        // One built-in type stands in front: it has a pencil and no bin.
        const defs = [getBlockTypeDef('work', []), ...names.map((name) => ({ id: `${n}-${name}`, name, icon: 'music' }))];
        flushSync(() => root.render(createElement(BlockTypeManager, {
          defs, onClose: noop, zClass: 'z-[41]', header,
          onPersist: (def: { id: string; deleted?: boolean }) => {
            const name = shown.find((x) => `${n}-${x}` === def.id);
            if (!def.deleted || !name) throw new Error('es wurde etwas anderes als das Löschen gespeichert');
            removed.push(name);
            draw(shown.filter((x) => x !== name));
          },
        })));
      };
      try {
        await walk('[data-block-type-page]', i18n.t('calendar.addType'), draw, removed, true);
      } finally { done(); }
    });
  },
});
