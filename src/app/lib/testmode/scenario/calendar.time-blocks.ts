import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { CONTACTS_KEY } from '@/app/auth/contacts';
import type { CalendarEvent, TimeBlock } from '@/app/types';
import { blocksOnDate, resolveBlockOnDate } from '@/app/lib/block-substitute';
import { reconcileEventPauses } from '@/app/lib/block-pause';
import { BLOCK_TYPES_KEY, blockTypeLocksPriority, getBlockTypeDef, resolveBlockTypes } from '@/app/lib/block-types';
import { blockAtMinute, getActiveBlockDndForSender } from '@/app/lib/block-dnd';
import i18n from '@/i18n/i18n';
import { DEFAULT_TAB_ID, TABS_KEY, emptyFilter, type MenschenTab } from '@/app/lib/menschen-tabs';
import { CATEGORIES_KEY } from '@/app/lib/contact-categories';
import { dropLocal, readLocal, writeLocal } from '@/app/lib/local-store';
import { whenCards } from '@/app/lib/core/app-core';
import { actDay } from '@/app/lib/day-core';
import { TIME_BLOCKS_KEY } from '@/app/lib/calendar-keys';
import { loadTimeBlocks } from '@/app/lib/time-blocks-store';
import { newNonce } from '@/app/lib/testmode/peer';
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { probeRoot } from '@/app/lib/testmode/probe-root';

/**
 * 4025 (card 5 5.10, 5.58, 5.80): the time blocks' rules on the core's cards
 * module — a pause with a substitute puts the substitute into the original's
 * window, one without leaves a hole; a pause made from an appointment goes
 * when the appointment goes and passes to another one in the window; the type
 * a task's block shows (built-in, override, tombstone, unknown id → the
 * neutral default, the priority lock); overlapping blocks — the first in rank
 * wins. Pure: made-up blocks and appointments, nothing of the person's read
 * or written.
 * 4477abb: one block added, changed and removed over the stored list, as the
 * native page does it — the person's list is swapped for an empty one and put
 * back within one synchronous turn.
 * 7074 (5.10.5): „Nicht stören" of a running block with whole lists let
 * through — „Freunde" lets a contact through who was never sorted, an own tab
 * the one sorted into it; an emptied entry, a stranger and another list do
 * not. The form offers „Freunde" and the own tabs, no list that can hold
 * nobody; a chosen tab of another device never shows as a raw id. Made-up
 * contacts, tabs and block, swapped in and put back the same way.
 */
export default scenarioOf({
  id: 'calendar.time-blocks',
  texts: {
    title: 'Alltag: Zeitblöcke',
    steps: {
      substitute: 'Ersatz-Block steht im Fenster des pausierten Blocks',
      pause: 'Pause geht mit ihrem Termin oder an den nächsten über',
      types: 'Block-Typ einer Aufgabe zeigt den richtigen Typ',
      rank: 'Bei Überschneidung gilt der oberste Block',
      change: 'Ein Block wird angelegt, geändert, verschoben und entfernt, ein unvollständiger abgelehnt',
      'own-type': 'Ein eigener Block-Typ wird angelegt und gelöscht, ein mitgebrachter bleibt',
      lists: '„Nicht stören“ lässt die gewählten Listen durch',
    },
  },
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const n = `testlauf-${newNonce()}`;
    const blk = (id: string, o: Partial<TimeBlock> = {}): TimeBlock => ({
      id: `${n}-${id}`, name: id, daysOfWeek: [0, 1, 2, 3, 4], startTime: '09:00', endTime: '12:00', isInterruptible: false, priority: 0, ...o,
    });
    await ctx.step('substitute', async () => {
      const sub = blk('Ersatz', { daysOfWeek: [5], startTime: '15:00', endTime: '16:00', color: 'pink' });
      const work = blk('Arbeit', { exceptions: [
        { id: `${n}-e1`, startDate: '2026-11-02', endDate: '2026-11-02', substituteBlockId: sub.id },
        { id: `${n}-e2`, startDate: '2026-11-03', endDate: '2026-11-03' },
      ] });
      const all = [work, sub];
      const monday = blocksOnDate(all, '2026-11-02', 0);
      if (monday.length !== 1 || monday[0].name !== 'Ersatz' || monday[0].startTime !== '09:00' || monday[0].endTime !== '12:00') throw new Error('der Ersatz steht nicht im Fenster des Originals');
      if (blocksOnDate(all, '2026-11-03', 1).length !== 0) throw new Error('eine Pause ohne Ersatz lässt den Block stehen');
      if (resolveBlockOnDate(work, '2026-11-04', all) !== work) throw new Error('an einem Tag ohne Pause gilt nicht der Block selbst');
    });
    await ctx.step('pause', async () => {
      const ev = { id: `${n}-arzt`, title: 'Arzt', date: '2026-11-02', startTime: '10:00', duration: '1h', reminder: 'none', reminders: [], color: 'blue' } as unknown as CalendarEvent;
      const other = { ...ev, id: `${n}-zweit`, title: 'Zweiter', startTime: '11:00' } as CalendarEvent;
      const block = blk('Arbeit', { exceptions: [{ id: `${n}-p`, startDate: '2026-11-02', endDate: '2026-11-02', eventId: ev.id }] });
      const gone = reconcileEventPauses([block], [ev], []);
      if (!gone || gone[0].exceptions !== undefined) throw new Error('die Pause bleibt, obwohl der Termin gelöscht ist');
      const passed = reconcileEventPauses([block], [ev, other], [other]);
      if (!passed || passed[0].exceptions?.[0]?.eventId !== other.id) throw new Error('die Pause geht nicht an den anderen Termin im Fenster über');
      if (reconcileEventPauses([block], [ev], [ev]) !== null) throw new Error('ein unveränderter Termin ändert die Pause');
    });
    await ctx.step('types', async () => {
      const stored = [{ id: 'work', name: 'Büro', icon: 'briefcase' }, { id: 'sleep', icon: 'moon', deleted: true }, { id: `${n}-chor`, name: 'Chor', icon: 'music', locksPriority: true }];
      const types = resolveBlockTypes(stored);
      if (types.some((t) => t.id === 'sleep')) throw new Error('ein gelöschter Typ wird angeboten');
      if (types.find((t) => t.id === 'work')?.name !== 'Büro') throw new Error('die Änderung am eingebauten Typ fehlt');
      if (getBlockTypeDef('toString', stored).i18nKey !== 'calendar.blockTypeBuffer') throw new Error('eine unbekannte Typ-Kennung zeigt keinen neutralen Typ');
      if (!blockTypeLocksPriority(`${n}-chor`, stored) || !blockTypeLocksPriority('fixed_meeting', stored)) throw new Error('der Vorrang eines Typs fehlt');
    });
    await ctx.step('rank', async () => {
      const ranked = [blk('Oben', { startTime: '09:00', endTime: '10:00' }), blk('Unten', { startTime: '09:30', endTime: '11:00', priority: 1 })];
      if (blockAtMinute(ranked, 9 * 60 + 45)?.name !== 'Oben') throw new Error('bei Überschneidung gewinnt nicht der erste in der Rangfolge');
      if (blockAtMinute(ranked, 10 * 60 + 30)?.name !== 'Unten') throw new Error('der zweite Block gilt nicht, wo er allein steht');
      if (blockAtMinute(ranked, 11 * 60) !== undefined) throw new Error('das Ende eines Blocks zählt noch zum Block');
    });
    await ctx.step('change', async () => {
      type Changed = { ok: boolean; changed?: string[]; removed?: string[] };
      const stamp = '2026-11-02T10:00:00.000Z';
      const put = (id: string, fields: Record<string, unknown>, created: Record<string, unknown>[] = []) => actDay<Changed>('blocks', 'put', { id: `${n}-${id}`, fields, stamp, created });
      const whole = { name: '  Arbeit ', daysOfWeek: [4, 0], startTime: '09:00', endTime: '12:00', isInterruptible: false, blockType: 'work', color: 'blue' };
      const before = readLocal(TIME_BLOCKS_KEY);
      let found: string | null = null;
      // 4477abf: buffers, do not disturb and reminders — stored as given, and gone again when they say nothing.
      const dressed = (): string | null => {
        const extras = () => { const [, b] = loadTimeBlocks(); return JSON.stringify([b?.bufferBefore, b?.bufferAfter, b?.doNotDisturb, b?.reminders]); };
        const quiet = { enabled: false, allowedContacts: ['list:friends'], notificationMode: 'vibration' };
        put('arbeit', { bufferBefore: { minutes: 0, name: ' Weg ' }, bufferAfter: { minutes: null, name: 'ohne Zahl' }, doNotDisturb: quiet, reminders: [{ preset: 'custom', customMinutes: 90 }] });
        const full = JSON.stringify([{ minutes: 0, name: 'Weg' }, null, quiet, [{ preset: 'custom', customMinutes: 90 }]]);
        if (extras() !== full) return `Puffer, Nicht stören und Erinnerung stehen so: ${extras()}`;
        put('arbeit', { bufferBefore: { minutes: null, name: 'Weg' }, doNotDisturb: { ...quiet, allowedContacts: [] }, reminders: [] });
        return extras() === '[null,null,null,null]' ? null : `nach dem Leeren steht noch ${extras()}`;
      };
      // 4477abg: a holiday with a block made for it — one step, that block's hours, no weekdays; a wrong order of days is refused.
      const away = (): string | null => {
        const off = (endDate: string, instead: string) => ({ exceptions: [{ id: `${n}-e`, startDate: '2026-11-05', endDate, substituteBlockId: `${n}-${instead}` }] });
        const made = (id: string) => ({ id: `${n}-${id}`, name: ' Urlaub ', blockType: 'leisure', color: 'green', isInterruptible: true });
        if (put('arbeit', off('2026-11-04', 'neu'), [made('neu')]).ok || loadTimeBlocks().length !== 2) return 'ein Urlaub, der vor seinem Beginn endet, wurde gespeichert';
        const did = put('arbeit', off('2026-11-06', 'neu'), [made('neu'), made('uebrig')]);
        const blocks = loadTimeBlocks();
        const instead = blocks[2];
        if (blocks.length !== 3 || instead.id !== `${n}-neu`) return `mit dem Ersatz stehen da: ${blocks.map((b) => b.id).join()}`;
        if (instead.name !== 'Urlaub' || instead.daysOfWeek.length || instead.startTime !== '09:00' || instead.endTime !== '12:00') return `der Ersatz steht so: ${JSON.stringify(instead)}`;
        if (did.changed?.join() !== `${n}-arbeit,${n}-neu`) return `mit dem Ersatz geändert gemeldet: ${did.changed?.join() ?? 'nichts'}`;
        actDay<Changed>('blocks', 'remove', { id: `${n}-neu`, stamp });
        put('arbeit', off('2026-11-05', 'ersatz'));
        return null;
      };
      // 4477abh: a block dragged to another place — the rest closes up, every block with a new rank is reported; an unknown one or no place is refused.
      const ordered = (): string | null => {
        const order = () => loadTimeBlocks().map((b) => `${b.id.slice(n.length + 1)}${b.priority}`).join();
        const move = (id: string, to?: number) => actDay<Changed>('blocks', 'move', { id: `${n}-${id}`, to, stamp });
        const did = move('arbeit', 0);
        if (order() !== 'arbeit0,ersatz1') return `nach dem Verschieben steht die Reihenfolge ${order()}`;
        if (did.changed?.slice().sort().join() !== `${n}-arbeit,${n}-ersatz`) return `beim Verschieben geändert gemeldet: ${did.changed?.join() ?? 'nichts'}`;
        if (move('fremd', 0).ok || move('arbeit').ok || order() !== 'arbeit0,ersatz1') return 'ein unbekannter Block oder ein fehlender Platz wurde angenommen';
        move('arbeit', 9);
        return order() === 'ersatz0,arbeit1' ? null : `hinter dem Ende abgelegt steht ${order()}`;
      };
      try {
        writeLocal(TIME_BLOCKS_KEY, '[]');
        if (put('leer', { ...whole, name: ' ' }).ok) found = 'ein Block ohne Namen wurde gespeichert';
        else if (put('nie', { ...whole, daysOfWeek: [] }).ok) found = 'ein neuer Block ohne Wochentag wurde gespeichert';
        else if (put('nacht', { ...whole, startTime: '22:00', endTime: '06:00' }).ok) found = 'ein Block über Mitternacht wurde gespeichert';
        else if (loadTimeBlocks().length) found = 'ein abgelehnter Block steht in der Liste';
        else {
          put('ersatz', { ...whole, name: 'Ersatz' });
          put('arbeit', { ...whole, exceptions: [{ id: `${n}-e`, startDate: '2026-11-02', endDate: '2026-11-02', substituteBlockId: `${n}-ersatz` }] });
          const did = put('arbeit', { name: 'Büro', color: 'pink' });
          const [, work] = loadTimeBlocks();
          if (did.changed?.join() !== `${n}-arbeit`) found = `geändert gemeldet: ${did.changed?.join() ?? 'nichts'}`;
          else if (work?.name !== 'Büro' || work.color !== 'pink' || work.daysOfWeek.join() !== '0,4' || work.endTime !== '12:00' || work.exceptions?.length !== 1 || work.updatedAt !== stamp) found = `nach der Änderung steht ${JSON.stringify(work)}`;
          else if ((found = dressed() ?? away() ?? ordered()) === null) {
            const gone = actDay<Changed>('blocks', 'remove', { id: `${n}-ersatz`, stamp });
            const left = loadTimeBlocks();
            if (gone.removed?.join() !== `${n}-ersatz`) found = 'der entfernte Block wird nicht gemeldet';
            else if (left.length !== 1 || left[0].id !== `${n}-arbeit` || left[0].priority !== 0) found = 'die Liste stimmt nach dem Entfernen nicht';
            else if (left[0].exceptions?.[0]?.substituteBlockId) found = 'der entfernte Block steht noch als Ersatz';
          }
        }
      } finally {
        if (before === null) dropLocal(TIME_BLOCKS_KEY);
        else writeLocal(TIME_BLOCKS_KEY, before);
      }
      if (found) throw new Error(found);
    });
    // 4477abh: „Typen verwalten" in one step in the core — made-up types over an emptied catalogue, the device's own put back.
    await ctx.step('own-type', async () => {
      const id = `${n}-typ`;
      const fields = { name: ' Garten ', icon: 'tree', color: 'green', locksPriority: true };
      const act = (q: 'putType' | 'removeType', a: Record<string, unknown>) => actDay<{ ok: boolean; changed?: string[] }>('blocks', q, { stamp: '2026-11-02T10:00:00.000Z', ...a });
      const before = readLocal(BLOCK_TYPES_KEY);
      let found: string | null = null;
      try {
        writeLocal(BLOCK_TYPES_KEY, '[]');
        const start = resolveBlockTypes().map((d) => d.id).join();
        if (act('putType', { id, fields: { ...fields, name: ' ' } }).ok || resolveBlockTypes().map((d) => d.id).join() !== start) found = 'ein eigener Typ ohne Namen wurde gespeichert';
        else {
          const did = act('putType', { id, fields });
          const own = getBlockTypeDef(id);
          act('putType', { id: 'work', fields: { ...fields, name: 'Arbeit', locksPriority: false }, said: 'Arbeit' });
          const kept = getBlockTypeDef('work');
          act('putType', { id: 'work', fields: { ...fields, name: 'Büro' }, said: 'Arbeit' });
          const named = getBlockTypeDef('work');
          if (did.changed?.join() !== id) found = `geändert gemeldet: ${did.changed?.join() ?? 'nichts'}`;
          else if (own.name !== 'Garten' || own.icon !== 'tree' || own.color !== 'green' || !blockTypeLocksPriority(id)) found = `der eigene Typ steht so: ${JSON.stringify(own)}`;
          else if (kept.name || kept.icon !== 'tree') found = `der mitgebrachte Typ steht nach neuem Symbol so: ${JSON.stringify(kept)}`;
          else if (named.name !== 'Büro') found = 'der neue Name eines mitgebrachten Typs fehlt';
          else if (act('removeType', { id: 'work' }).ok || !resolveBlockTypes().some((d) => d.id === 'work')) found = 'ein mitgebrachter Typ ließ sich löschen';
          else if (!act('removeType', { id }).ok || resolveBlockTypes().some((d) => d.id === id)) found = 'der gelöschte Typ wird noch angeboten';
          else if (getBlockTypeDef(id).name === 'Garten') found = 'ein Block des gelöschten Typs zeigt noch dessen Namen';
        }
      } finally {
        if (before === null) dropLocal(BLOCK_TYPES_KEY);
        else writeLocal(BLOCK_TYPES_KEY, before);
      }
      if (found) throw new Error(found);
    });
    await ctx.step('lists', async () => {
      const { DndSettingsForm } = await import('@/app/components/TimeBlockEditor');
      const hex = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
      const [never, sorted, emptied, stranger] = [hex(), hex(), hex(), hex()];
      const tab: MenschenTab = { id: `user-${n}`, label: `Reiter ${n}`, isDefault: false, filter: emptyFilter(), sortMode: 'az' };
      const elsewhere = `user-${n}-fern`;
      const friends = i18n.t('menschen.categories.friends');
      const { host, root, done } = probeRoot(ctx.signal);
      const keys = [TIME_BLOCKS_KEY, CONTACTS_KEY, TABS_KEY, CATEGORIES_KEY] as const;
      const before = keys.map((k) => readLocal(k));
      let found: string | null = null;
      try {
        writeLocal(CONTACTS_KEY, JSON.stringify([never, sorted, emptied].map((deviceId, i) => ({ deviceId, displayName: `Kontakt ${i}` }))));
        writeLocal(TABS_KEY, JSON.stringify([{ id: DEFAULT_TAB_ID, label: '', isDefault: true, filter: emptyFilter(), sortMode: 'activity' }, tab]));
        writeLocal(CATEGORIES_KEY, JSON.stringify({ [sorted]: [tab.id], [emptied]: [] }));
        const through = (list: string) => {
          const block = blk('Ruhe', { doNotDisturb: { enabled: true, allowedContacts: [`list:${list}`], notificationMode: 'silent' } });
          writeLocal(TIME_BLOCKS_KEY, JSON.stringify([block]));
          // Monday, 2 November 2026, 10:00: inside the block.
          const who = { nie: never, einsortiert: sorted, geleert: emptied, fremd: stranger };
          return Object.entries(who).filter(([, id]) => getActiveBlockDndForSender(id, new Date(2026, 10, 2, 10, 0)) === null).map(([k]) => k).join();
        };
        for (const [list, want] of [['friends', 'nie'], [tab.id, 'einsortiert'], ['family', '']]) {
          const got = through(list);
          if (got !== want) { found = `die Liste „${list}“ lässt durch: „${got}“ statt „${want}“`; break; }
        }
        if (!found) {
          const dnd = { enabled: true, allowedContacts: [`list:${elsewhere}`], notificationMode: 'silent' as const };
          flushSync(() => root.render(createElement(DndSettingsForm, { dnd, onChange: () => {} })));
          if ((host.textContent ?? '').includes(elsewhere)) found = 'ein Reiter eines anderen Geräts steht als rohe Kennung da';
          const box = host.querySelector<HTMLElement>('[role="button"][aria-expanded]');
          flushSync(() => box?.click());
          const offered = [...host.querySelectorAll('button[aria-pressed]')].map((b) => (b.textContent ?? '').trim()).filter((x) => !x.startsWith('Kontakt '));
          const modes = ['calendar.dndSilent', 'calendar.dndVibration', 'calendar.dndNormal'].map((k) => i18n.t(k));
          const lists = offered.filter((x) => !modes.includes(x));
          if (!found && lists.join() !== [friends, tab.label].join()) found = `angeboten werden die Listen „${lists.join('“, „')}“`;
        }
      } finally {
        keys.forEach((k, i) => { const b = before[i]; if (b === null) dropLocal(k); else writeLocal(k, b); });
        done();
      }
      if (found) throw new Error(found);
    });
  },
});
