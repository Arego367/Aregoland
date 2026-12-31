import { scenarioOf } from '@/app/lib/testmode/scenarios';
import i18n from '@/i18n/i18n';
import { whenCards } from '@/app/lib/core/app-core';
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { probeRoot } from '@/app/lib/testmode/probe-root';

/**
 * 5812 (card 0.1.61 „Settings per page", 2.4.30, 5.3, 5.4): Einstellungen ›
 * Alltag is a list of pages, each gear opens only its page's settings. Renders
 * `CalendarSettingsTab` off-screen in this device's bundle. `list`: one card,
 * six rows in order — Tagesansicht, Wochenansicht, Monatsansicht, Neuer
 * Termin, Homescreen-Widget, Vergangenes (7048). `pages`: each page (as its gear opens it) carries
 * its title in the head and exactly its group heads. `back`: a row opens its
 * page, the back arrow returns to the list. `gear`: the page gear of „Neuer
 * Termin" is named „Neuer Termin einstellen", the Monat gear „Monatsansicht
 * einstellen", „Alltag einstellen" is gone. Nothing is set (the pages only read).
 */
export default scenarioOf({
  id: 'calendar.settings-pages',
  texts: {
    title: 'Alltag-Einstellungen je Seite',
    steps: {
      list: 'Liste der sechs Seiten',
      pages: 'Jede Seite nur mit ihren Gruppen',
      back: 'Zeile öffnet die Seite, Zurück zur Liste',
      gear: 'Zahnrad auf „Neuer Termin“ und Monat',
    },
  },
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const { default: CalendarSettingsTab } = await import('@/app/components/settings/CalendarSettingsTab');
    const noop = () => {};
    const nav = { onBack: noop, onOpenProfile: noop, onOpenQRCode: noop, onOpenSettings: noop };
    const css = 'position:fixed;left:-10000px;top:0;width:390px;height:844px;visibility:hidden';
    const title = (host: HTMLElement) => [...host.querySelectorAll('header h1')].map((h) => (h.textContent ?? '').trim()).pop() ?? '';
    const rows = (host: HTMLElement) => [...host.querySelectorAll('button')].filter((b) => !b.closest('header')).map((b) => (b.textContent ?? '').trim());
    const heads = (host: HTMLElement) => [...host.querySelectorAll('section h3')].map((h) => (h.textContent ?? '').trim());
    const tick = () => new Promise<void>((r) => setTimeout(r, 0));
    const listWant = ['Tagesansicht', 'Wochenansicht', 'Monatsansicht', 'Neuer Termin', 'Homescreen-Widget', 'Vergangenes'];
    await ctx.step('list', async () => {
      const { host, root, done } = probeRoot(ctx.signal, css);
      try {
        flushSync(() => root.render(createElement(CalendarSettingsTab, nav)));
        const got = rows(host);
        if (got.join(' · ') !== listWant.join(' · ')) throw new Error(`Zeilen „${got.join('“, „')}“ statt „${listWant.join('“, „')}“`);
        if (heads(host).length) throw new Error(`die Liste trägt Gruppen-Köpfe: ${heads(host).join(', ')}`);
        if (title(host) !== i18n.t('dashboard.calendar')) throw new Error(`Titel „${title(host)}“`);
      } finally { done(); }
    });
    await ctx.step('pages', async () => {
      const want: Array<[('day' | 'week' | 'month' | 'newEvent' | 'widget' | 'past'), string, string[]]> = [
        ['day', 'Tagesansicht', ['groupTasks', 'groupEvents', 'layoutTitle', 'cookingTitle']],
        ['week', 'Wochenansicht', ['weekTitle']],
        ['month', 'Monatsansicht', ['birthdaysTitle']],
        ['newEvent', 'Neuer Termin', ['groupEvents']],
        ['widget', 'Homescreen-Widget', ['widgetTitle']],
        ['past', 'Vergangenes', ['autoTitle']],
      ];
      const headText = (k: string) => i18n.t(k === 'autoTitle' ? 'past.autoTitle' : k.startsWith('group') || k === 'widgetTitle' ? `calendarSettings.${k}` : `daySettings.${k}`);
      for (const [page, name, groups] of want) {
        const { host, root, done } = probeRoot(ctx.signal, css);
        try {
          flushSync(() => root.render(createElement(CalendarSettingsTab, { ...nav, page })));
          if (title(host) !== name) throw new Error(`${page}: Titel „${title(host)}“ statt „${name}“`);
          const got = heads(host).map((h) => h.toLowerCase());
          const soll = groups.map((g) => headText(g).toLowerCase());
          if (got.join(' · ') !== soll.join(' · ')) throw new Error(`„${name}“: Gruppen „${got.join('“, „')}“ statt „${soll.join('“, „')}“`);
          const text = host.textContent ?? '';
          const has = (k: string) => text.includes(i18n.t(k));
          if (page === 'day' && (has('settings.durationPresets') || has('calendar.savedLabels'))) throw new Error('„Tagesansicht“ trägt Dauer-Vorschläge oder Labels');
          if (page === 'day' && !(has('calendarSettings.spaceLayersTitle') && has('calendar.icsImportMenu'))) throw new Error('„Tagesansicht“ ohne Haus-Termine oder .ics');
          if (page === 'newEvent' && !(has('settings.durationPresets') && has('calendar.savedLabels'))) throw new Error('„Neuer Termin“ ohne Dauer-Vorschläge oder Labels');
          if (page === 'newEvent' && (has('calendarSettings.spaceLayersTitle') || has('calendar.icsImportMenu'))) throw new Error('„Neuer Termin“ trägt Haus-Termine oder .ics');
        } finally { done(); }
      }
    });
    await ctx.step('back', async () => {
      const { host, root, done } = probeRoot(ctx.signal, css);
      try {
        flushSync(() => root.render(createElement(CalendarSettingsTab, nav)));
        const row = [...host.querySelectorAll('button')].find((b) => !b.closest('header') && (b.textContent ?? '').trim() === 'Wochenansicht');
        if (!row) throw new Error('keine Zeile „Wochenansicht“');
        flushSync(() => row.click());
        await tick();
        if (title(host) !== 'Wochenansicht') throw new Error(`die Zeile öffnet „${title(host)}“`);
        const back = host.querySelector<HTMLElement>('header [data-device-back]');
        if (!back) throw new Error('kein Zurück-Pfeil auf „Wochenansicht“');
        flushSync(() => back.click());
        await tick();
        if (rows(host).join(' · ') !== listWant.join(' · ')) throw new Error(`Zurück zeigt „${rows(host).join('“, „')}“ statt der Liste`);
      } finally { done(); }
    });
    await ctx.step('gear', async () => {
      const { default: AppHeader } = await import('@/app/components/AppHeader');
      const { host, root, done } = probeRoot(ctx.signal, css);
      try {
        flushSync(() => root.render(createElement(AppHeader, { title: i18n.t('calendar.newEvent'), ...nav, pageGear: { label: i18n.t('calendar.gearNewEvent'), onSettings: noop } })));
        if (!host.querySelector('header [aria-label="Neuer Termin einstellen"]')) throw new Error('kein Zahnrad „Neuer Termin einstellen“ im Kopf');
      } finally { done(); }
      if (i18n.t('calendar.gearMonth') !== 'Monatsansicht einstellen') throw new Error(`Monat-Zahnrad heißt „${i18n.t('calendar.gearMonth')}“`);
      if (i18n.exists('calendar.gearModule')) throw new Error('„Alltag einstellen“ steht noch');
    });
  },
});
