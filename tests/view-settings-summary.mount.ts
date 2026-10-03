/**
 * Test helper for `view-settings-summary.spec.ts` (2840). Mounts the collapsed
 * `inline` CollapsibleSection inside the same card frame the Tage tab uses
 * (CalendarScreen: `mx-1 … border px-3`), at a given screen width, with the
 * real title and a chosen summary. Served by the Vite dev server like the
 * other `*.mount.ts`; never in the production build.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import CollapsibleSection from '@/app/components/CollapsibleSection';
import i18n from '@/i18n/i18n';

export const HOST_ID = 'view-settings-summary-host';

export async function mountViewSettings(width: number, rows: { title: string; summary: string }[]): Promise<void> {
  await i18n.changeLanguage('de');
  // Layout is measured: the stylesheet and fonts must be in first.
  await import('@/styles/index.css');
  await document.fonts.ready;
  await new Promise(resolve => requestAnimationFrame(() => resolve(null)));

  for (const id of ['root', 'boot-splash']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }
  document.getElementById(HOST_ID)?.remove();
  const host = document.createElement('div');
  host.id = HOST_ID;
  host.style.width = `${width}px`;
  document.body.appendChild(host);

  createRoot(host).render(
    React.createElement(
      'div',
      null,
      rows.map((row, i) =>
        React.createElement(
          'div',
          { key: i, 'data-row': i, className: 'mx-1 mb-2 bg-surface border border-line rounded-2xl px-3 py-1' },
          React.createElement(CollapsibleSection, {
            variant: 'inline',
            title: row.title === 'calendar.daysViewSettings' ? i18n.t('calendar.daysViewSettings') : row.title,
            summary: row.summary,
            isOpen: false,
            onToggle: () => {},
          }),
        ),
      ),
    ),
  );
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(null))));
}

/**
 * Cut = the laid-out text is wider than its box. Measured on the text itself
 * (a Range), not with scrollWidth: scrollWidth is rounded to whole pixels and
 * missed a title shrunk by a fraction of a pixel — enough for the browser to
 * draw „Ansicht einstell…" (2840n).
 */
function cut(el: HTMLElement): boolean {
  const range = document.createRange();
  range.selectNodeContents(el);
  return range.getBoundingClientRect().width > el.getBoundingClientRect().width + 0.01;
}

/** Per row: is the title cut, is the summary cut, does anything leave the button. */
export function measure(): { titleCut: boolean; summaryCut: boolean; summaryWidth: number; overflow: boolean }[] {
  const host = document.getElementById(HOST_ID)!;
  return [...host.querySelectorAll<HTMLElement>('[data-row]')].map((row) => {
    const button = row.querySelector<HTMLElement>('button[aria-expanded]')!;
    const title = button.querySelector<HTMLElement>('.truncate')!;
    const summary = button.querySelector<HTMLElement>('span.truncate')!;
    const b = button.getBoundingClientRect();
    const overflow = [...button.children].some((c) => {
      const r = c.getBoundingClientRect();
      return r.left < b.left - 0.5 || r.right > b.right + 0.5;
    });
    return {
      titleCut: cut(title),
      summaryCut: cut(summary),
      summaryWidth: summary.getBoundingClientRect().width,
      overflow,
    };
  });
}
