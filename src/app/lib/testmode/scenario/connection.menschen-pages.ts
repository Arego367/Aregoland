import { scenarioOf } from '@/app/lib/testmode/scenarios';
import i18n from '@/i18n/i18n';
import { isChildLocked } from '@/app/lib/child-lock';
import { whenCards } from '@/app/lib/core/app-core';
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { probeRoot } from '@/app/lib/testmode/probe-root';
import { CONTACT_CARD_SCENARIO_MS, loadContactCard } from '@/app/lib/testmode/scenario-shared';

export default scenarioOf({
  id: 'connection.menschen-pages',
  texts: {
    title: 'Menschen-Einstellungen als Seiten, Kontakt löschen fragt zweimal',
    steps: {
      list: 'Einstellungen › Menschen: fünf Zeilen Liste, Chat, Kontakte, Profil-Sichtbarkeit, Anrufe',
      pages: 'Jede Seite trägt ihren Titel und nur ihre Gruppe',
      'add-way': '„Kontakt hinzufügen“ steht als erster Knopf auf „Kontakte“, nicht auf „Liste“',
      back: 'Eine Zeile öffnet ihre Seite, Zurück führt in die Liste',
      gear: 'Das Zahnrad im Chat heißt „Chat einstellen“',
      delete: 'Kontakt: „Löschen“ fragt in der Leiste, Abbrechen behält, „Ja, löschen“ löscht einmal',
      relic: 'Ein Anruf mit Geräte-Kennung als Name steht unter dem aufgelösten Namen',
    },
  },
  timeoutMs: CONTACT_CARD_SCENARIO_MS,
  async run(ctx) {
    await whenCards();
    const { default: MenschenSettingsTab } = await import('@/app/components/settings/MenschenSettingsTab');
    const noop = () => {};
    const t = (k: string, o?: Record<string, unknown>) => i18n.t(k, o) as string;
    const nav = { onBack: noop, onOpenProfile: noop, onOpenQRCode: noop, onOpenSettings: noop, t };
    const css = 'position:fixed;left:-10000px;top:0;width:390px;height:844px;visibility:hidden';
    const title = (host: HTMLElement) => [...host.querySelectorAll('header h1')].map((h) => (h.textContent ?? '').trim()).pop() ?? '';
    const rows = (host: HTMLElement) => [...host.querySelectorAll('button')].filter((b) => !b.closest('header')).map((b) => (b.textContent ?? '').trim());
    const heads = (host: HTMLElement) => [...host.querySelectorAll('section h3')].map((h) => (h.textContent ?? '').trim().toLowerCase());
    const tick = () => new Promise<void>((r) => setTimeout(r, 0));
    const listWant = ['Liste', 'Chat', 'Kontakte', 'Profil-Sichtbarkeit', 'Anrufe'];
    await ctx.step('list', async () => {
      const { host, root, done } = probeRoot(ctx.signal, css);
      try {
        flushSync(() => root.render(createElement(MenschenSettingsTab, nav)));
        const got = rows(host);
        if (got.join(' · ') !== listWant.join(' · ')) throw new Error(`Zeilen „${got.join('“, „')}“ statt „${listWant.join('“, „')}“`);
        if (heads(host).length) throw new Error(`die Liste trägt Gruppen-Köpfe: ${heads(host).join(', ')}`);
        if (title(host) !== i18n.t('dashboard.menschen')) throw new Error(`Titel „${title(host)}“`);
      } finally { done(); }
    });
    await ctx.step('pages', async () => {
      const want: Array<['liste' | 'chat' | 'kontakte' | 'sichtbarkeit' | 'anrufe', string, string]> = [
        ['liste', 'Liste', 'settings.menschenPage.groupList'],
        ['chat', 'Chat', 'settings.menschenPage.groupTransfer'],
        ['kontakte', 'Kontakte', 'settings.menschenPage.groupContacts'],
        ['sichtbarkeit', 'Profil-Sichtbarkeit', 'settings.profileVisibility'],
        ['anrufe', 'Anrufe', 'settings.menschenPage.groupCalls'],
      ];
      const schutz = i18n.t('settings.menschenPage.groupProtection').toLowerCase();
      for (const [page, name, group] of want) {
        const { host, root, done } = probeRoot(ctx.signal, css);
        try {
          flushSync(() => root.render(createElement(MenschenSettingsTab, { ...nav, page })));
          if (title(host) !== name) throw new Error(`${page}: Titel „${title(host)}“ statt „${name}“`);
          const got = heads(host).filter((h) => !(page === 'kontakte' && h === schutz));
          const soll = i18n.t(group).toLowerCase();
          if (got.join(' · ') !== soll) throw new Error(`„${name}“: Gruppen „${got.join('“, „')}“ statt „${soll}“`);
        } finally { done(); }
      }
    });
    // 6298: „Kontakt hinzufügen“ stands first on the page „Kontakte“ and not on
    // „Liste“ (the page the Menschen gear opens) — the way the KZ's tools walk
    // (Menü › Einstellungen › Menschen › Kontakte, card 4.16).
    await ctx.step('add-way', async () => {
      const label = i18n.t(isChildLocked() ? 'menschen.addContactDisabled' : 'menschen.addContactBtn');
      for (const page of ['kontakte', 'liste'] as const) {
        const { host, root, done } = probeRoot(ctx.signal, css);
        try {
          flushSync(() => root.render(createElement(MenschenSettingsTab, { ...nav, page })));
          const add = host.querySelector<HTMLButtonElement>('[data-add-contact]');
          if (page === 'liste') {
            if (add) throw new Error('„Kontakt hinzufügen“ steht auf „Liste“ – das Zahnrad von Menschen führt sonst nicht mehr zu „Kontakte“');
            continue;
          }
          if (!add) throw new Error('kein „Kontakt hinzufügen“ auf „Kontakte“');
          if ((add.textContent ?? '').trim() !== label) throw new Error(`der Knopf heißt „${(add.textContent ?? '').trim()}“ statt „${label}“`);
          const first = [...host.querySelectorAll('button')].find((b) => !b.closest('header'));
          if (first !== add) throw new Error(`„Kontakt hinzufügen“ ist nicht der erste Knopf auf „Kontakte“ (erster: „${(first?.textContent ?? '').trim()}“)`);
        } finally { done(); }
      }
    });
    // 6416 (Aras Q1715 = 1): a new tab never takes a name „Wer es sieht“
    // already shows. Only typed and Enter on a taken name — the tick is never
    // pressed, so no tab is written.
    await ctx.step('tab-name', async () => {
      const { host, root, done } = probeRoot(ctx.signal, css);
      try {
        flushSync(() => root.render(createElement(MenschenSettingsTab, { ...nav, page: 'liste' })));
        const open = [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) => (b.textContent ?? '').trim() === i18n.t('menschen.menu.newTab'));
        if (!open) throw new Error('kein Knopf „Neuer Reiter“ auf „Liste“');
        flushSync(() => open.click());
        await tick();
        const field = host.querySelector<HTMLInputElement>(`input[aria-label="${i18n.t('settings.menschenPage.newTabName')}"]`);
        if (!field) throw new Error('kein Feld „Name des Reiters“');
        const save = () => host.querySelector<HTMLButtonElement>(`button[aria-label="${i18n.t('settings.menschenPage.newTabSave')}"]`);
        const tabCount = () => host.querySelectorAll('[role="radio"]').length;
        const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
        const type = async (v: string) => {
          flushSync(() => { setValue?.call(field, v); field.dispatchEvent(new Event('input', { bubbles: true })); });
          await tick();
        };
        const preset = i18n.t('menschen.categories.friends');
        const cases: Array<[string, string | null]> = [
          [`  ${preset.toLocaleUpperCase()} `, i18n.t('settings.menschenPage.newTabTakenPreset')],
          [i18n.t('menschen.tabs.activity').toLocaleLowerCase(), i18n.t('settings.menschenPage.newTabTakenTab')],
          ['Testreiter 6416 frei', null],
        ];
        for (const [name, want] of cases) {
          await type(name);
          const text = host.textContent ?? '';
          const button = save();
          if (!button) throw new Error('kein Haken „Reiter speichern“');
          if (want === null) {
            for (const k of ['newTabTakenPreset', 'newTabTakenTab']) {
              if (text.includes(i18n.t(`settings.menschenPage.${k}`))) throw new Error(`„${name}“: Fehlerzeile „${i18n.t(`settings.menschenPage.${k}`)}“ bei freiem Namen`);
            }
            if (button.disabled) throw new Error(`„${name}“: Haken gesperrt bei freiem Namen`);
            continue;
          }
          if (!text.includes(want)) throw new Error(`„${name}“: keine Fehlerzeile „${want}“`);
          if (field.getAttribute('aria-invalid') !== 'true') throw new Error(`„${name}“: Feld nicht als fehlerhaft markiert`);
          if (!button.disabled) throw new Error(`„${name}“: Haken nicht gesperrt`);
          const before = tabCount();
          flushSync(() => { field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); });
          await tick();
          if (tabCount() !== before) throw new Error(`„${name}“: Enter legte einen Reiter an`);
        }
      } finally { done(); }
    });
    await ctx.step('back', async () => {
      const { host, root, done } = probeRoot(ctx.signal, css);
      try {
        flushSync(() => root.render(createElement(MenschenSettingsTab, nav)));
        const row = [...host.querySelectorAll('button')].find((b) => !b.closest('header') && (b.textContent ?? '').trim() === 'Anrufe');
        if (!row) throw new Error('keine Zeile „Anrufe“');
        flushSync(() => row.click());
        await tick();
        if (title(host) !== 'Anrufe') throw new Error(`die Zeile öffnet „${title(host)}“`);
        const back = host.querySelector<HTMLElement>('header [data-device-back]');
        if (!back) throw new Error('kein Zurück-Pfeil auf „Anrufe“');
        flushSync(() => back.click());
        await tick();
        if (rows(host).join(' · ') !== listWant.join(' · ')) throw new Error(`Zurück zeigt „${rows(host).join('“, „')}“ statt der Liste`);
      } finally { done(); }
    });
    await ctx.step('gear', async () => {
      const { default: AppHeader } = await import('@/app/components/AppHeader');
      const { host, root, done } = probeRoot(ctx.signal, css);
      try {
        flushSync(() => root.render(createElement(AppHeader, { title: 'Chat', ...nav, pageGear: { label: i18n.t('chat.settingsGear'), onSettings: noop } })));
        if (!host.querySelector('header [aria-label="Chat einstellen"]')) throw new Error('kein Zahnrad „Chat einstellen“ im Kopf');
      } finally { done(); }
    });
    await ctx.step('delete', async () => {
      const { ContactDetailModal } = await loadContactCard();
      // A made-up contact (device-id shaped, in no store); the remove is a stand-in.
      const id = 'a5812b0de1e7';
      const removed: string[] = [];
      const contact = { id, name: 'Testkontakt Löschen', type: 'individual' as const, categories: [], avatar: '' };
      const { host, root, done } = probeRoot(ctx.signal, css);
      try {
        flushSync(() => root.render(createElement(ContactDetailModal, {
          contact, inFrame: true, onClose: noop, onUpdateContact: noop,
          onRemoveContact: (cid: string) => { removed.push(cid); },
          onOpenProfile: noop, onOpenQRCode: noop, onOpenSettings: noop,
        })));
        const btn = (label: string) => [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) => !b.closest('header') && (b.textContent ?? '').trim() === label);
        const del = i18n.t('common.delete');
        const first = btn(del);
        if (!first) throw new Error('kein „Löschen“ in der Leiste');
        flushSync(() => first.click());
        await tick();
        const ask = i18n.t('contactDetail.deleteTitle', { name: contact.name });
        if (!(host.textContent ?? '').includes(ask)) throw new Error(`Stufe 1 fragt nicht „${ask}“`);
        if (document.querySelector('[role="alertdialog"]')) throw new Error('es öffnet ein Fenster statt der Frage in der Leiste');
        const keep = btn(i18n.t('common.cancel'));
        if (!keep) throw new Error('kein „Abbrechen“ in Stufe 1');
        flushSync(() => keep.click());
        await tick();
        if (removed.length) throw new Error('„Abbrechen“ hat gelöscht');
        const again = btn(del);
        if (!again) throw new Error('nach „Abbrechen“ steht „Löschen“ nicht wieder');
        flushSync(() => again.click());
        await tick();
        const second = btn(del);
        if (!second) throw new Error('Stufe 1 ohne „Löschen“');
        flushSync(() => second.click());
        await tick();
        if (!(host.textContent ?? '').includes(i18n.t('common.confirmSureTitle'))) throw new Error('Stufe 2 fragt nicht „Bist du sicher?“');
        const yes = btn(i18n.t('common.confirmYesDelete'));
        if (!yes) throw new Error('kein „Ja, löschen“');
        flushSync(() => yes.click());
        await tick();
        if (removed.join(',') !== id) throw new Error(`„Ja, löschen“ löschte ${removed.length}× (${removed.join(', ') || 'nichts'})`);
      } finally { done(); }
    });
    await ctx.step('relic', async () => {
      const { buildMenschenFrom, gatherMenschen } = await import('@/app/lib/menschen');
      // A made-up call whose stored name is another bare device id (old call logs).
      const id = 'a5812b0de1e8';
      const g = gatherMenschen();
      g.calls = [...g.calls, { id: 'tm-5812bx-relic', contactId: id, contactName: 'b5812b0de1e9', callType: 'audio', direction: 'incoming', timestamp: Date.now(), durationSeconds: 12 }];
      const resolved = 'Aufgelöster Name';
      const entries = buildMenschenFrom(g, {
        name: (rid) => (rid === id ? resolved : rid),
        requestName: (r) => r.displayName ?? r.deviceId,
        sharePreview: (f) => f.displayName ?? f.deviceId,
        hidden: () => false,
      });
      const row = entries.find((e) => e.id === id);
      if (!row) throw new Error('der Anruf steht nicht in der Liste');
      if (row.name !== resolved) throw new Error(`die Zeile heißt „${row.name}“ statt des aufgelösten Namens`);
    });
  },
});
