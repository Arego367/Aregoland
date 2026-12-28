import { scenarioOf } from '@/app/lib/testmode/scenarios';
import i18n from '@/i18n/i18n';
import { loadLocaleFromBundle } from '@/i18n/locale-loader';
import { GroupEventsCard } from '@/app/components/GroupTasksArea';
import { createElement, type ReactElement } from 'react';
import { flushSync } from 'react-dom';
import { probeRoot } from '@/app/lib/testmode/probe-root';

/**
 * 6497 (card 0.1.121): the card „Gruppen-Termine" shows its N rows whole. The
 * rows of one group differ in height (a date tile with its year is taller), so
 * the box adds up the rows it shows instead of one row times N — before, the
 * third row was cut ~24 px at the bottom. And the card's heading and gear name
 * come from the English source: the English bundle carries its own text for
 * them, not the German one filled in at build. Drawn off-screen, nothing kept.
 */
export default scenarioOf({
  id: 'calendar.group-events-card',
  timeoutMs: 20_000,
  async run(ctx) {
    await ctx.step('rows', async () => {
      const { host, root, done } = probeRoot(ctx.signal, 'position:fixed;left:-10000px;top:0;width:320px;visibility:hidden');
      try {
        const heights = [52, 52, 76, 52, 76];
        const entries = heights.map((h, i) => ({
          key: `r${i}`,
          past: false,
          row: createElement('div', { key: `r${i}`, 'data-task-card': '', 'data-row': String(i), style: { height: `${h}px` } }),
        }));
        for (const atOnce of [2, 3, 4]) {
          flushSync(() => root.render(createElement(GroupEventsCard, { entries, atOnce, groupName: 'Testlauf', onSettings: () => {} })));
          const box = host.querySelector<HTMLElement>('[data-row="0"]')?.parentElement;
          if (!box) throw new Error('no rows drawn');
          const bottom = box.getBoundingClientRect().bottom;
          for (let i = 0; i < atOnce; i++) {
            const row = box.querySelector<HTMLElement>(`[data-row="${i}"]`)!;
            const cut = row.getBoundingClientRect().bottom - bottom;
            if (cut > 1) throw new Error(`${atOnce} at once: row ${i + 1} (${heights[i]} px) cut ${Math.round(cut)} px at the bottom`);
          }
          if (box.scrollHeight <= box.clientHeight) throw new Error(`${atOnce} at once: the rest does not scroll inside`);
        }
      } finally {
        done();
      }
    });
    // 5988bj: the row's label replaces its content for a screen reader, so what
    // the row says beside the title has to stand in its description.
    await ctx.step('read-out', async () => {
      const { CircleEventRow, CircleListRow } = await import('@/app/components/KreisScreen');
      const { SpaceEventRow } = await import('@/app/components/SpaceEventManagerSection');
      const { host, root, done } = probeRoot(ctx.signal, 'position:fixed;left:-10000px;top:0;width:320px;visibility:hidden');
      const readOut = (row: ReactElement): string => {
        flushSync(() => root.render(row));
        const ids = host.querySelector('button')?.getAttribute('aria-describedby')?.split(' ') ?? [];
        return ids.map((id) => {
          const part = host.ownerDocument.getElementById(id)?.cloneNode(true) as HTMLElement | undefined;
          part?.querySelectorAll('[aria-hidden="true"]').forEach((el) => el.remove());
          return part?.textContent ?? '';
        }).join(' ');
      };
      const lacks = (what: string, said: string, wanted: string[]) => {
        const gone = wanted.filter((w) => !said.includes(w));
        if (gone.length) throw new Error(`${what}: a screen reader does not get ${gone.join(', ')} (it gets: ${said || 'nothing'})`);
      };
      try {
        const names = ['Testlauf Ada', 'Testlauf Ben', 'Testlauf Cem', 'Testlauf Dea', 'Testlauf Eli'];
        const item = { key: 'tm-row', eventId: 'tm-row', title: 'Testlauf', date: '2031-10-14', startTime: '15:00', endTime: '16:00', allDay: false, people: [] };
        const persons = names.map((name, i) => ({ id: `tm-row-${i}`, name }));
        lacks('group appointment', readOut(createElement(CircleEventRow, { item, tag: { kind: 'person', persons }, onOpen: () => {} })), ['2031', '15:00', '16:00', ...names]);
        lacks('group appointment for all', readOut(createElement(CircleEventRow, { item, tag: { kind: 'all' }, onOpen: () => {} })), ['2031', i18n.t('kreis.assignedAll')]);
        const list = { id: 'tm-row-list', title: 'Testlauf', items: [] } as unknown as Parameters<typeof CircleListRow>[0]['list'];
        lacks('group list', readOut(createElement(CircleListRow, { list, onOpen: () => {} })), [i18n.t('kreis.listItems', { count: 0 })]);
        const event = { id: 'tm-row-house', title: 'Testlauf', eventDate: '2031-10-14', eventTime: '15:00', eventLocation: 'Testlauf Saal' } as unknown as Parameters<typeof SpaceEventRow>[0]['event'];
        lacks('house appointment', readOut(createElement(SpaceEventRow, { event, canManage: true, onWeb: true, formatDate: (iso) => iso ?? '', onOpen: () => {} })), ['2031-10-14', '15:00', 'Testlauf Saal', i18n.t('spaces.events.onTheWeb')]);
      } finally {
        done();
      }
    });
    await ctx.step('english', async () => {
      const en = ((await loadLocaleFromBundle('en')).kreis ?? {}) as Record<string, unknown>;
      const de = ((await loadLocaleFromBundle('de')).kreis ?? {}) as Record<string, unknown>;
      const german = ['areaGroupEvents', 'areaGroupTasks', 'areaSettingsAria', 'eventsVisibleInGroup', 'tasksVisibleInGroup', 'tasksShowInAlltag', 'areaHideHint']
        .filter((k) => typeof en[k] !== 'string' || en[k] === de[k]);
      if (german.length) throw new Error(`English reads the German text for kreis.${german.join(', kreis.')}`);
    });
  },
});
