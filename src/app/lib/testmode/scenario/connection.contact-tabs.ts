import { scenarioOf } from '@/app/lib/testmode/scenarios';
import i18n from '@/i18n/i18n';
import { type MenschenEntry } from '@/app/lib/menschen';
import { DEFAULT_TAB_ID, TABS_KEY, categoryLabel, emptyFilter, entryMatchesFilter, loadOwnTabs, loadTabs, tabRowFilter, type MenschenTab } from '@/app/lib/menschen-tabs';
import { CATEGORIES_AT_KEY, CATEGORIES_KEY, loadContactCategories } from '@/app/lib/contact-categories';
import { peopleAct } from '@/app/lib/core/people-core';
import { dropLocal, readLocal, writeLocal } from '@/app/lib/local-store';
import { whenCards } from '@/app/lib/core/app-core';
import { newNonce } from '@/app/lib/testmode/peer';
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { probeRoot } from '@/app/lib/testmode/probe-root';
import { CONTACT_CARD_SCENARIO_MS, loadContactCard } from '@/app/lib/testmode/scenario-shared';

/**
 * 6084 (cards 4.3, 4.4, 4.23): sorting a contact into one's own Menschen tabs
 * — made-up tabs and contacts on this device's own core, the real store put
 * back in the same turn. The first tab keeps the contact a „friend" (who sees
 * the profile does not change by sorting), a second tap takes him out; a
 * deleted tab leaves every contact; a tab somebody is sorted into shows only
 * those persons (no houses), one nobody is in shows everyone, a row waiting
 * for my answer shows anyway; a tab id from another device shows nowhere; the
 * contact page offers the own tabs under „Zu Reiter hinzufügen" and says so
 * when there is none. Nothing is sent: the core is asked directly, not the
 * distributor.
 */
export default scenarioOf({
  id: 'connection.contact-tabs',
  texts: {
    title: 'Kontakt in eigene Reiter einsortieren',
    steps: {
      sort: 'Erster Reiter behält „Freunde“, zweites Tippen nimmt ihn heraus',
      drop: 'Gelöschter Reiter verschwindet bei jedem Kontakt',
      filter: 'Reiter mit Einsortierten zeigt nur sie, leerer Reiter zeigt alle',
      label: 'Reiter heißt nach seinem Namen, fremder Reiter zeigt keine rohe Kennung',
      page: 'Kontaktseite bietet die eigenen Reiter oder sagt, wo man einen anlegt',
    },
  },
  timeoutMs: CONTACT_CARD_SCENARIO_MS,
  async run(ctx) {
    await whenCards();
    const n = newNonce();
    const tabA: MenschenTab = { id: `user-${n}-a`, label: `Testlauf A ${n}`, isDefault: false, filter: emptyFilter(), sortMode: 'az' };
    const tabB: MenschenTab = { id: `user-${n}-b`, label: `Testlauf B ${n}`, isDefault: false, filter: emptyFilter(), sortMode: 'activity' };
    const hex = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
    const who = hex();
    const other = hex();
    const at = new Date(2020, 0, 1, 12, 0).toISOString();
    /** Runs `fn` over made-up tabs and categories; the stored ones come back before anything else runs. */
    const over = <T,>(tabs: MenschenTab[], cats: Record<string, string[]>, fn: () => T): T => {
      const keys = [TABS_KEY, CATEGORIES_KEY, CATEGORIES_AT_KEY] as const;
      const before = keys.map((k) => readLocal(k));
      try {
        writeLocal(TABS_KEY, JSON.stringify([{ id: DEFAULT_TAB_ID, label: '', isDefault: true, filter: emptyFilter(), sortMode: 'activity' }, ...tabs]));
        writeLocal(CATEGORIES_KEY, JSON.stringify(cats));
        writeLocal(CATEGORIES_AT_KEY, '{}');
        return fn();
      } finally {
        keys.forEach((k, i) => { const b = before[i]; if (b === null) dropLocal(k); else writeLocal(k, b); });
      }
    };
    const toggle = (id: string, tab: string) => peopleAct<string | null>('categories', { op: 'toggleTab', id, tab, at });
    await ctx.step('sort', async () => {
      const [first, second] = over([tabA], {}, () => {
        const one = toggle(who, tabA.id);
        const read1 = loadContactCategories()[who];
        toggle(who, tabA.id);
        return [{ one, read1 }, loadContactCategories()[who]] as const;
      });
      if (!first.one) throw new Error('sorting into a tab was refused');
      if (JSON.stringify(first.read1) !== JSON.stringify(['friends', tabA.id])) throw new Error(`after the first tap he carries ${JSON.stringify(first.read1)}, not „friends" and the tab`);
      const sent = JSON.parse(first.one) as { deviceId: string; categories: string[]; updatedAt: string };
      if (sent.deviceId !== who || sent.updatedAt !== at || JSON.stringify(sent.categories) !== JSON.stringify(first.read1)) throw new Error(`the entry for the own devices reads ${first.one}`);
      if (JSON.stringify(second) !== '["friends"]') throw new Error(`after the second tap he carries ${JSON.stringify(second)}, not only „friends"`);
      // 6084i: a group is never sorted — an own tab shows persons only.
      const group = over([tabA], {}, () => [toggle(`gruppe-${n}`, tabA.id), loadContactCategories()[`gruppe-${n}`]] as const);
      if (group[0] !== null || group[1] !== undefined) throw new Error('a group id was sorted into a tab');
    });
    await ctx.step('drop', async () => {
      const [changed, after] = over([tabA, tabB], { [who]: ['friends', tabA.id, tabB.id], [other]: [tabA.id] }, () => {
        const c = JSON.parse(peopleAct<string>('categories', { op: 'dropTab', tab: tabA.id, at })) as unknown[];
        return [c, loadContactCategories()] as const;
      });
      if (changed.length !== 2) throw new Error(`deleting a tab changed ${changed.length} contacts, not 2`);
      if (JSON.stringify(after[who]) !== JSON.stringify(['friends', tabB.id])) throw new Error(`after deleting, he carries ${JSON.stringify(after[who])}`);
      if (JSON.stringify(after[other]) !== '[]') throw new Error(`after deleting, the other carries ${JSON.stringify(after[other])}`);
    });
    await ctx.step('filter', async () => {
      const person = (id: string, categories: string[], extra: Record<string, unknown> = {}) => ({ id, kind: 'person', name: id, categories, ...extra }) as unknown as MenschenEntry;
      const house = { id: `room-${n}`, kind: 'room', name: 'Haus' } as unknown as MenschenEntry;
      const inA = person(who, ['friends', tabA.id]);
      const out = person(other, ['friends']);
      const asks = person(`c6084${n}`, [], { contactRequest: true });
      const rows = [inA, out, asks, house];
      const shown = (tab: MenschenTab, list: MenschenEntry[]) => list.filter((e) => entryMatchesFilter(e, tabRowFilter(tab, list))).map((e) => e.id);
      const a = shown(tabA, rows);
      if (JSON.stringify(a) !== JSON.stringify([who, asks.id])) throw new Error(`the tab with one person shows ${a.join(', ')}`);
      const b = shown(tabB, rows);
      if (b.length !== rows.length) throw new Error(`a tab nobody is in shows ${b.length} of ${rows.length} rows`);
      const all = shown(loadTabs()[0], rows);
      if (all.length !== rows.length) throw new Error(`„Aktivität" shows ${all.length} of ${rows.length} rows`);
    });
    await ctx.step('label', async () => {
      const t = i18n.t.bind(i18n) as (key: string, opts?: Record<string, unknown>) => string;
      if (categoryLabel(tabA.id, [tabA], t) !== tabA.label) throw new Error('an own tab does not show by its label');
      if (categoryLabel(tabB.id, [tabA], t) !== null) throw new Error('a tab of another device shows as a raw id');
      if (categoryLabel('friends', [], t) !== i18n.t('menschen.categories.friends')) throw new Error('„friends" does not show translated');
    });
    await ctx.step('page', async () => {
      const { ContactDetailModal } = await loadContactCard();
      const noop = () => {};
      const css = 'position:fixed;left:-10000px;top:0;width:390px;height:844px;visibility:hidden';
      const contact = { id: who, name: 'Testkontakt Reiter', type: 'individual' as const, categories: [], avatar: '' };
      const open = (tabs: MenschenTab[]) => {
        const { host, root, done } = probeRoot(ctx.signal, css);
        try {
          return over(tabs, { [who]: ['friends', tabA.id] }, () => {
            if (JSON.stringify(loadOwnTabs().map((x) => x.id)) !== JSON.stringify(tabs.map((x) => x.id))) throw new Error('the own tabs do not read back in their order');
            flushSync(() => root.render(createElement(ContactDetailModal, { contact, inFrame: true, onClose: noop, onUpdateContact: noop, onOpenProfile: noop, onOpenQRCode: noop, onOpenSettings: noop })));
            const button = [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) => (b.textContent ?? '').trim() === i18n.t('contactDetail.addToTab'));
            if (!button) throw new Error('no „Zu Reiter hinzufügen" on the contact page');
            flushSync(() => button.click());
            return host.textContent ?? '';
          });
        } finally { done(); }
      };
      const withTabs = open([tabA, tabB]);
      if (!withTabs.includes(tabA.label) || !withTabs.includes(tabB.label)) throw new Error('the panel does not offer the own tabs');
      if (!withTabs.includes(i18n.t('contactDetail.cardTabs'))) throw new Error('no group „Reiter" on the contact page');
      const none = open([]);
      if (!none.includes(i18n.t('contactDetail.noOwnTab'))) throw new Error('without an own tab the panel does not say where to make one');
    });
  },
});
