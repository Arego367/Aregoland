import { scenarioOf } from '@/app/lib/testmode/scenarios';
import i18n from '@/i18n/i18n';
import { whenCards } from '@/app/lib/core/app-core';
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { probeRoot } from '@/app/lib/testmode/probe-root';

/**
 * 5812 (card 0 App Module 0.1.124 „The page pattern", 0.1.8): every former
 * window in Alltag is a page — the one header, the content in cards with a
 * heading over each, the actions fixed in a bottom bar, deleting asks in that
 * bar. Renders the appointment's page (`EventDetailModal`, a made-up own
 * appointment of a weekly series, one invitee) and „Farbe wählen" off-screen
 * in this device's bundle. `detail`: the header's h1 is the title, the card
 * heads TERMIN and EINGELADENE stand, the bar holds Löschen · Duplizieren in
 * one row and „Bearbeiten" last. `delete`: „Löschen" turns the bar into the
 * question (stage 1 with the three series choices), no dialog opens, the
 * second tap gives stage 2 „Bist du sicher?" with „Ja, löschen"; „Abbrechen"
 * brings the bar back and nothing was deleted. `color`: „Mehr Farben" opens
 * the page „Farbe wählen" (header, heads FARBEN AUSWAHL, EIGENE FARBE,
 * VORSCHAU, bar „Übernehmen"); back closes it. Nothing of the person's is
 * read or written.
 */
export default scenarioOf({
  id: 'calendar.page-pattern',
  texts: {
    title: 'Alltag-Fenster als Seiten',
    steps: {
      detail: 'Termin als Seite mit Karten und Balken',
      delete: 'Löschen fragt im Balken, zweistufig',
      color: '„Farbe wählen“ als Seite',
    },
  },
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const { EventDetailModal } = await import('@/app/components/CalendarScreen');
    const noop = () => {};
    const css = 'position:fixed;left:-10000px;top:0;width:390px;height:844px;visibility:hidden';
    const tick = () => new Promise<void>((r) => setTimeout(r, 0));
    const heads = (el: ParentNode) => [...el.querySelectorAll('section h3')].map((h) => (h.textContent ?? '').trim().toLowerCase());
    const label = (b: Element) => (b.textContent ?? '').trim();
    const event = {
      id: 'tm-page-pattern-5812', title: 'Prüf-Termin', date: '2026-12-07', startTime: '15:30', duration: '1h',
      reminder: 'none', color: 'blue', rrule: 'FREQ=WEEKLY',
      invitees: [{ deviceId: 'AL-TM-PAGE-5812', displayName: 'Prüf-Gast', status: 'accepted' }],
    } as unknown as Parameters<typeof EventDetailModal>[0]['event'];
    let deleted = 0;
    const page = () => createElement(EventDetailModal, {
      event, instanceDate: '2026-12-14', onClose: noop, onEdit: noop, onDuplicate: noop,
      onDelete: () => { deleted += 1; },
      onOpenProfile: noop, onOpenQRCode: noop, onOpenSettings: noop,
    });
    const delWord = i18n.t('common.delete');
    await ctx.step('detail', async () => {
      const { host, root, done } = probeRoot(ctx.signal, css);
      try {
        flushSync(() => root.render(page()));
        const h1 = (host.querySelector('header h1')?.textContent ?? '').trim();
        if (h1 !== 'Prüf-Termin') throw new Error(`Kopf „${h1}“ statt des Termintitels`);
        const got = heads(host);
        for (const k of ['calendar.detailCardEvent', 'calendar.invitees']) {
          if (!got.includes(i18n.t(k).toLowerCase())) throw new Error(`keine Überschrift „${i18n.t(k)}“ (stehen: ${got.join(', ')})`);
        }
        const bar = host.querySelector('[data-page-bar]');
        if (!bar) throw new Error('kein Balken unten');
        const buttons = [...bar.querySelectorAll('button')].map(label);
        const want = [delWord, i18n.t('calendar.duplicate'), i18n.t('common.edit')];
        if (buttons.join(' · ') !== want.join(' · ')) throw new Error(`Balken „${buttons.join('“, „')}“ statt „${want.join('“, „')}“`);
        if (host.querySelector('[role="dialog"], [role="alertdialog"]')) throw new Error('die Seite steht in einem Fenster');
      } finally { done(); }
    });
    await ctx.step('delete', async () => {
      const { host, root, done } = probeRoot(ctx.signal, css);
      deleted = 0;
      try {
        flushSync(() => root.render(page()));
        const del = [...host.querySelectorAll('[data-page-bar] button')].find((b) => label(b) === delWord) as HTMLElement | undefined;
        if (!del) throw new Error(`kein „${delWord}“ im Balken`);
        flushSync(() => del.click());
        await tick();
        const q = () => host.querySelector('[data-page-delete-stage]');
        if (q()?.getAttribute('data-page-delete-stage') !== '1') throw new Error('der Balken wird nicht zur Frage');
        if (document.querySelector('[role="alertdialog"]')) throw new Error('ein Fenster geht auf');
        if (!(q()?.textContent ?? '').includes('„Prüf-Termin“')) throw new Error('die Frage nennt den Termin nicht');
        if ((q()?.querySelectorAll('[role="radio"]').length ?? 0) !== 3) throw new Error('keine drei Serien-Wahlen');
        const again = [...(q()?.querySelectorAll('button') ?? [])].find((b) => label(b) === delWord) as HTMLElement | undefined;
        if (!again) throw new Error(`kein zweites „${delWord}“ in der Frage`);
        flushSync(() => again.click());
        await tick();
        if (q()?.getAttribute('data-page-delete-stage') !== '2') throw new Error('keine zweite Stufe');
        const text = q()?.textContent ?? '';
        if (!text.includes(i18n.t('common.confirmSureTitle')) || !text.includes(i18n.t('common.confirmYesDelete'))) throw new Error('Stufe 2 ohne „Bist du sicher?“ oder „Ja, löschen“');
        const cancel = [...(q()?.querySelectorAll('button') ?? [])].find((b) => label(b) === i18n.t('common.cancel')) as HTMLElement | undefined;
        if (!cancel) throw new Error('kein „Abbrechen“');
        flushSync(() => cancel.click());
        await tick();
        if (q()) throw new Error('„Abbrechen“ lässt die Frage stehen');
        if (deleted !== 0) throw new Error('es wurde gelöscht');
      } finally { done(); }
    });
    await ctx.step('color', async () => {
      const { default: EventColorField } = await import('@/app/components/EventColorField');
      const { host, root, done } = probeRoot(ctx.signal, css);
      try {
        flushSync(() => root.render(createElement(EventColorField, { value: 'blue', onChange: noop, previewTitle: 'Prüf-Termin', ariaLabel: 'Farbe' })));
        const more = host.querySelector<HTMLElement>(`[aria-label="${i18n.t('common.colors.more')}"]`);
        if (!more) throw new Error('kein „Mehr Farben“');
        flushSync(() => more.click());
        const colorPage = document.querySelector<HTMLElement>('[data-color-page]');
        if (!colorPage) throw new Error('„Farbe wählen“ ist keine Seite');
        colorPage.style.visibility = 'hidden';
        if (colorPage.closest('[role="dialog"]')) throw new Error('„Farbe wählen“ steht in einem Fenster');
        const h1 = (colorPage.querySelector('header h1')?.textContent ?? '').trim();
        if (h1 !== i18n.t('common.colors.sheetTitle')) throw new Error(`Kopf „${h1}“`);
        const got = heads(colorPage);
        for (const k of ['common.colors.selection', 'common.colors.own', 'common.colors.preview']) {
          if (!got.includes(i18n.t(k).toLowerCase())) throw new Error(`keine Überschrift „${i18n.t(k)}“`);
        }
        const take = [...colorPage.querySelectorAll('[data-page-bar] button')].map(label);
        if (take.join() !== i18n.t('common.colors.take')) throw new Error(`Balken „${take.join('“, „')}“`);
        const back = colorPage.querySelector<HTMLElement>('header [data-device-back]');
        if (!back) throw new Error('kein Zurück-Pfeil');
        flushSync(() => back.click());
        await tick();
        if (document.querySelector('[data-color-page]')) throw new Error('Zurück schließt „Farbe wählen“ nicht');
      } finally { done(); }
    });
  },
});
