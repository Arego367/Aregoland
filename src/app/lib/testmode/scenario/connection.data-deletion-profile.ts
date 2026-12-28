import { scenarioOf } from '@/app/lib/testmode/scenarios';
import i18n from '@/i18n/i18n';
import { readLocal } from '@/app/lib/local-store';
import { whenCards } from '@/app/lib/core/app-core';
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { probeRoot } from '@/app/lib/testmode/probe-root';
import { deviceLockedHint } from '@/app/auth/device-trust';
import { openDialogs } from '@/app/lib/testmode/scenario-shared';

/**
 * 6051k (card 2 My Account 2.1.20, 2.4.27, 2.4.28; card 10 CloudSettingsTab):
 * the card „Daten löschen" stands at the very bottom of the profile, below
 * „Speichern", and no longer in the Wolke. Renders off-screen in this device's
 * bundle; nothing is deleted — every question is answered with „Abbrechen",
 * and the account deletion is a stand-in that only counts.
 * `place`: ProfileScreen — the group „Daten löschen" comes after the
 * „Speichern" button, is the last group of the page, and carries „Profildaten
 * löschen", „Konto löschen", „Lokal löschen" in this order.
 * `wolke`: CloudSettingsTab — no „Daten löschen"; „Datenexport (DSGVO)" is the
 * last group.
 * `ask`: each row asks first (the question stands, the dialog stands for a
 * moment only); „Abbrechen" closes it, the profile stays as it was and the
 * account deletion never ran. „Konto löschen" on a device that is offline or
 * not confirmed is greyed out instead — then its hint stands and no question.
 * `follow` (7096, 2.1.10): an open profile page over a made-up profile takes a
 * change and a deletion from another own device, keeps what the person typed,
 * and an edited entry keeps its place (`profile-form-check.ts`).
 */
export default scenarioOf({
  id: 'connection.data-deletion-profile',
  texts: {
    title: '„Daten löschen“ steht unten im Profil, nicht mehr in der Wolke',
    steps: {
      place: 'Profil: „Daten löschen“ unter „Speichern“, ganz unten, mit Profildaten löschen, Konto löschen, Lokal löschen',
      wolke: 'Wolke: kein „Daten löschen“, „Datenexport (DSGVO)“ ist die letzte Gruppe',
      ask: 'Jede Zeile fragt erst, „Abbrechen“ löscht nichts',
      follow: 'Offenes Profil übernimmt Ändern und Löschen vom anderen Gerät, Getipptes bleibt',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    await whenCards();
    const noop = () => {};
    const t = (k: string, o?: Record<string, unknown>) => i18n.t(k, o) as string;
    const nav = { onBack: noop, onOpenProfile: noop, onOpenQRCode: noop, onOpenSettings: noop, onOpenHelp: noop };
    const css = 'position:fixed;left:-10000px;top:0;width:390px;height:844px;visibility:hidden';
    const settle = () => new Promise<void>((r) => setTimeout(r, 80));
    const groupTitle = i18n.t('settings.deleteData');
    const heads = (host: HTMLElement) => [...host.querySelectorAll('section h3')];
    const rowsWant = [i18n.t('settings.deleteProfile'), i18n.t('settings.resetAccount'), i18n.t('settings.localDeleteAction')];
    const dialogText = () => openDialogs().map((d) => d.textContent ?? '').join(' ');
    const dialogButton = (text: string): HTMLButtonElement | undefined => {
      for (const d of openDialogs()) {
        const hit = [...d.querySelectorAll<HTMLButtonElement>('button')].find((b) => (b.textContent ?? '').trim() === text);
        if (hit) return hit;
      }
      return undefined;
    };
    const waitClosed = async () => {
      const until = Date.now() + 2_000;
      while (openDialogs().length && Date.now() < until) await settle();
      if (openDialogs().length) throw new Error('nach „Abbrechen“ steht die Frage noch');
    };
    await ctx.step('place', async () => {
      const { default: ProfileScreen } = await import('@/app/components/ProfileScreen');
      const { host, root, done } = probeRoot(ctx.signal, css);
      try {
        flushSync(() => root.render(createElement(ProfileScreen, { ...nav, onResetAccount: async () => ({ ok: true }) as never })));
        await settle();
        const all = heads(host);
        const head = all.find((h) => (h.textContent ?? '').trim() === groupTitle);
        if (!head) throw new Error(`keine Gruppe „${groupTitle}“ im Profil`);
        if (all[all.length - 1] !== head) throw new Error(`nach „${groupTitle}“ steht noch „${(all[all.length - 1].textContent ?? '').trim()}“`);
        const save = [...host.querySelectorAll('button')].find((b) => (b.textContent ?? '').trim() === i18n.t('common.save'));
        if (!save) throw new Error('kein „Speichern“ im Profil');
        if (!(save.compareDocumentPosition(head) & Node.DOCUMENT_POSITION_FOLLOWING)) throw new Error(`„${groupTitle}“ steht über „Speichern“`);
        const text = head.closest('section')?.textContent ?? '';
        const at = rowsWant.map((r) => text.indexOf(r));
        if (at.some((i) => i < 0)) throw new Error(`es fehlt „${rowsWant.filter((_, i) => at[i] < 0).join('“, „')}“`);
        if (!(at[0] < at[1] && at[1] < at[2])) throw new Error(`Reihenfolge nicht „${rowsWant.join('“, „')}“`);
      } finally { done(); }
    });
    await ctx.step('wolke', async () => {
      const { default: CloudSettingsTab } = await import('@/app/components/settings/CloudSettingsTab');
      const { host, root, done } = probeRoot(ctx.signal, css);
      try {
        flushSync(() => root.render(createElement(CloudSettingsTab, { ...nav, onOpenSearch: noop })));
        await settle();
        const all = heads(host).map((h) => (h.textContent ?? '').trim());
        if (all.includes(groupTitle)) throw new Error(`„${groupTitle}“ steht noch in der Wolke`);
        const last = all[all.length - 1];
        if (last !== i18n.t('settings.gdprExport')) throw new Error(`letzte Gruppe der Wolke „${last ?? '—'}“ statt „${i18n.t('settings.gdprExport')}“`);
      } finally { done(); }
    });
    await ctx.step('ask', async () => {
      const { default: DataDeletionSection } = await import('@/app/components/settings/DataDeletionSection');
      const { PROFILE_KEY } = await import('@/app/lib/own-profile-sync');
      let resets = 0;
      const profileBefore = readLocal(PROFILE_KEY);
      const { host, root, done } = probeRoot(ctx.signal, 'position:fixed;left:-10000px;top:0;width:390px;');
      try {
        flushSync(() => root.render(createElement(DataDeletionSection, { t, onResetAccount: async () => { resets += 1; return { ok: false, error: 'testlauf' } as never; } })));
        const ask = async (row: string, titleKey: string) => {
          const btn = host.querySelector<HTMLButtonElement>(`button[aria-label="${row}"]`);
          if (!btn) throw new Error(`kein Knopf an „${row}“`);
          if (btn.disabled) return false;
          flushSync(() => btn.click());
          await settle();
          const want = i18n.t(titleKey);
          if (!dialogText().includes(want)) throw new Error(`„${row}“ fragt nicht „${want}“`);
          const cancel = dialogButton(i18n.t('common.cancel'));
          if (!cancel) throw new Error(`kein „Abbrechen“ an der Frage von „${row}“`);
          flushSync(() => cancel.click());
          await waitClosed();
          return true;
        };
        await ask(rowsWant[0], 'settings.deleteProfileConfirmTitle');
        if (!(await ask(rowsWant[1], 'settings.resetConfirmTitle'))) {
          // offline or not confirmed: greyed out, and it says why
          const text = host.textContent ?? '';
          if (!text.includes(deviceLockedHint(t)) && !text.includes(i18n.t('settings.resetOfflineHint'))) throw new Error('„Konto löschen“ ist gesperrt, ohne zu sagen warum');
        }
        await ask(rowsWant[2], 'settings.localDeleteConfirmTitle');
        if (resets) throw new Error(`die Konto-Löschung lief ${resets}×`);
        if (readLocal(PROFILE_KEY) !== profileBefore) throw new Error('das Profil hat sich geändert');
      } finally { done(); }
    });
    await ctx.step('follow', async () => {
      const { openProfileFollows } = await import('@/app/lib/testmode/profile-form-check');
      openProfileFollows(ctx.signal, Date.now().toString(36));
    });
  },
});
