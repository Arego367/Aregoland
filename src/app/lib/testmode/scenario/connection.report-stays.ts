import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { apiUrl } from '@/app/lib/server-base';
import { reportsReady } from '@/app/lib/reports-core';
import { getSessionToken } from '@/app/auth/session-token';
import i18n from '@/i18n/i18n';
import { type StoredMessage } from '@/app/lib/chats';
import { whenCards } from '@/app/lib/core/app-core';
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { probeRoot } from '@/app/lib/testmode/probe-root';
import { openDialogs } from '@/app/lib/testmode/scenario-shared';

/**
 * 6137 (card 0 0.1.104, 0.134.4, 0.134.11; Vision 1B.2B.3G „Melden bleibt bei
 * dir"): a chat report stays on this device, and only a house report still
 * reaches us.
 * `window`: the report page for a made-up message opens in its quick view with
 * „Für dich gespeichert …", „Bearbeiten" and „Meldung speichern" — and no
 * „Meldung senden".
 * `save`: „Meldung speichern" keeps it on the device („Gespeichert, nur bei
 * dir", the report in „Meine Meldungen") and nothing goes to /support/report;
 * the fingerprint's confirmation is answered here with a stand-in, so nothing
 * reaches the server at all. The saved report is deleted again.
 * `list` (6251at, card 0 P38): the real „Meine Meldungen" (SavedReportsTab)
 * shows the row „Meldung: <name>" without a sent badge; opened: the reported
 * message with name and time to the second, „Ergänzen", „Als Datei teilen",
 * no „Jetzt an Aregoland senden"; „Löschen" asks twice and only „Ja,
 * löschen" deletes it, and its row is gone. The list is drawn off-screen and
 * read only for this run's row; the person's own reports stay untouched.
 * `door`: signaling refuses a chat report (410 report_stays_on_device) and any
 * change to one, and still takes a house report — sent with a reason that does
 * not exist, so it is refused for that (400) and no ticket is made.
 * The page is portalled to the body; it is moved off-screen in the same
 * synchronous move, before the browser draws.
 */
export default scenarioOf({
  id: 'connection.report-stays',
  texts: {
    title: 'Melden bleibt auf dem Gerät',
    steps: {
      window: 'Melde-Seite zeigt „Bearbeiten“ und „Meldung speichern“, kein „Meldung senden“',
      save: '„Meldung speichern“ legt sie nur auf diesem Gerät ab, nichts geht an Aregoland',
      list: '„Meine Meldungen“ zeigt sie ohne „Gesendet“, mit „Ergänzen“ und „Als Datei teilen“; „Löschen“ fragt zweimal',
      door: 'Server lehnt Chat-Meldungen ab und nimmt Haus-Meldungen weiter an',
    },
  },
  timeoutMs: 75_000,
  async run(ctx) {
    await whenCards();
    await Promise.race([reportsReady(), new Promise((r) => setTimeout(r, 30_000))]);
    const t = (k: string, o?: Record<string, unknown>) => i18n.t(k, o) as string;
    const settle = () => new Promise<void>((r) => setTimeout(r, 80));
    const name = 'Testlauf';
    const now = Date.now();
    const history: StoredMessage[] = [1, 2, 3].map((n) => ({
      id: `testlauf-melden-${n}`, text: `Testnachricht ${n}`, sender: n === 2 ? 'me' : 'them',
      timestamp: '', at: now - (4 - n) * 60_000, status: 'read', type: 'text',
    }) as StoredMessage);
    const reported = history[2];
    const { default: ReportSheet } = await import('@/app/components/ReportSheet');
    const { listSavedReports, deleteSavedReport } = await import('@/app/lib/saved-reports');
    const { host, root, done } = probeRoot(ctx.signal, 'position:fixed;left:-10000px;top:0;width:390px;height:844px;visibility:hidden');
    void host;
    const hide = () => {
      for (const el of document.querySelectorAll<HTMLElement>('[data-report-page]')) el.style.cssText += ';left:-10000px;visibility:hidden';
    };
    const page = () => document.querySelector<HTMLElement>('[data-report-page]');
    const button = (label: string) => [...(page()?.querySelectorAll<HTMLButtonElement>('button') ?? [])].find((b) => (b.textContent ?? '').trim() === label);
    const sent: string[] = [];
    const realFetch = window.fetch;
    const before = new Set((await listSavedReports()).map((r) => r.id));
    try {
      window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (/\/support\/report/.test(url)) {
          sent.push(url);
          // The fingerprint's confirmation gets a stand-in answer: nothing of this run reaches the server.
          return Promise.resolve(new Response(JSON.stringify({ error: 'testlauf' }), { status: 503, headers: { 'Content-Type': 'application/json' } }));
        }
        return realFetch(input, init);
      };
      await ctx.step('window', async () => {
        flushSync(() => root.render(createElement(ReportSheet, {
          open: true, onClose: () => {}, target: { kind: 'message', name, deviceId: null }, firstName: name,
          history, reported, senderOf: () => ({ name, deviceId: null }), canBlock: false,
        })));
        hide();
        await settle();
        const text = page()?.textContent ?? '';
        if (!text) throw new Error('die Melde-Seite steht nicht');
        if (!text.includes(t('chat.report.introQuick', { name }))) throw new Error(`es fehlt „${t('chat.report.introQuick', { name })}“`);
        if (!button(t('chat.report.editShort'))) throw new Error(`kein „${t('chat.report.editShort')}“`);
        if (!button(t('chat.report.save'))) throw new Error(`kein „${t('chat.report.save')}“`);
        if (text.includes(t('chat.report.send'))) throw new Error(`„${t('chat.report.send')}“ steht noch auf der Seite`);
      });
      await ctx.step('save', async () => {
        const save = button(t('chat.report.save'));
        if (!save) throw new Error(`kein „${t('chat.report.save')}“`);
        flushSync(() => save.click());
        const until = Date.now() + 15_000;
        while (!(page()?.textContent ?? '').includes(t('chat.report.savedTitle')) && Date.now() < until) { hide(); await settle(); }
        hide();
        const text = page()?.textContent ?? '';
        if (!text.includes(t('chat.report.savedTitle'))) throw new Error(`nach „Meldung speichern“ kein „${t('chat.report.savedTitle')}“: ${text.slice(0, 160)}`);
        if (!text.includes(t('chat.report.savedWhereAmend'))) throw new Error('der Satz, wo die Meldung liegt, fehlt');
        const out = sent.filter((u) => !/\/support\/report-proof/.test(u));
        if (out.length) throw new Error(`die Meldung ging hinaus: ${out.join(', ')}`);
        const mine = (await listSavedReports()).filter((r) => !before.has(r.id));
        if (mine.length !== 1 || mine[0].target.name !== name) throw new Error(`gespeichert: ${mine.length} neue Meldungen statt einer für „${name}“`);
        if (mine[0].messages.length < 1) throw new Error('die gespeicherte Meldung trägt keine Nachricht');
      });
      // 6251at (card 0 P38): „Meine Meldungen" as the person sees it — the real
      // SavedReportsTab in the same off-screen root, while the saved report stands.
      await ctx.step('list', async () => {
        const { default: SavedReportsTab } = await import('@/app/components/SavedReportsTab');
        const noop = () => {};
        flushSync(() => root.render(createElement(SavedReportsTab, {
          onBack: noop, onOpenProfile: noop, onOpenQRCode: noop, onOpenSettings: noop,
        })));
        const rowLabel = t('help.reportRowTitle', { name });
        const ours = (): HTMLElement | undefined => [...host.querySelectorAll<HTMLElement>('button,[role="button"]')]
          .find((b) => (b.textContent ?? '').includes(rowLabel));
        const until = Date.now() + 10_000;
        while (!ours() && Date.now() < until) await settle();
        const row = ours();
        if (!row) throw new Error(`keine Zeile „${rowLabel}“ unter „Meine Meldungen“`);
        const rowText = row.textContent ?? '';
        for (const badge of [t('help.reportSent'), t('help.reportNotSent')]) {
          if (rowText.includes(badge)) throw new Error(`die Zeile trägt „${badge}“`);
        }
        flushSync(() => row.click());
        await settle();
        const view = host.textContent ?? '';
        if (view.includes(t('help.reportSendLater'))) throw new Error(`„${t('help.reportSendLater')}“ steht in der Meldung`);
        if (!view.includes(reported.text)) throw new Error('die gemeldete Nachricht steht nicht in der Meldung');
        if (!view.includes(name)) throw new Error(`der Name „${name}“ steht nicht in der Meldung`);
        if (!/\d{1,2}[:.]\d{2}[:.]\d{2}/.test(view)) throw new Error('die Zeit der Nachricht steht nicht auf die Sekunde da');
        const viewButton = (label: string) => [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) => (b.textContent ?? '').trim() === label);
        if (!viewButton(t('help.reportAmend'))) throw new Error(`kein „${t('help.reportAmend')}“`);
        if (!viewButton(t('help.reportShare'))) throw new Error(`kein „${t('help.reportShare')}“`);
        const del = viewButton(t('help.reportDelete'));
        if (!del) throw new Error(`kein „${t('help.reportDelete')}“`);
        const dialogButton = (label: string): HTMLButtonElement | undefined => {
          for (const d of openDialogs()) {
            const hit = [...d.querySelectorAll<HTMLButtonElement>('button')].find((b) => (b.textContent ?? '').trim() === label);
            if (hit) return hit;
          }
          return undefined;
        };
        const dialogText = () => openDialogs().map((d) => d.textContent ?? '').join(' ');
        flushSync(() => del.click());
        await settle();
        if (!dialogText().includes(t('help.reportDeleteTitle'))) throw new Error(`Stufe 1 fragt nicht „${t('help.reportDeleteTitle')}“`);
        const first = dialogButton(t('help.reportDelete'));
        if (!first) throw new Error(`Stufe 1 hat kein „${t('help.reportDelete')}“`);
        first.click();
        await settle();
        if ((await listSavedReports()).some((r) => !before.has(r.id)) === false) throw new Error('schon Stufe 1 hat gelöscht');
        if (!dialogText().includes(t('common.confirmSureTitle'))) throw new Error('Stufe 2 fragt nicht „Bist du sicher?“');
        const label = t('help.reportDelete').trim();
        const yes = t('common.confirmYes', { action: /\s/.test(label) ? label : label.charAt(0).toLocaleLowerCase() + label.slice(1) });
        const second = dialogButton(yes);
        if (!second) throw new Error(`Stufe 2 hat kein „${yes}“`);
        second.click();
        const gone = Date.now() + 10_000;
        while ((await listSavedReports()).some((r) => !before.has(r.id)) && Date.now() < gone) await settle();
        if ((await listSavedReports()).some((r) => !before.has(r.id))) throw new Error(`„${yes}“ hat die Meldung nicht gelöscht`);
        const back = Date.now() + 5_000;
        while (ours() && Date.now() < back) await settle();
        if (ours()) throw new Error('die Zeile steht nach dem Löschen noch in der Liste');
        // 6419: the row is gone as soon as the list re-reads, but on a slow engine the
        // report view may still stand a moment before the empty list replaces it.
        if (before.size === 0) {
          const empty = Date.now() + 5_000;
          while (!(host.textContent ?? '').includes(t('help.moreRequestsEmpty')) && Date.now() < empty) await settle();
        }
        if (before.size === 0 && !(host.textContent ?? '').includes(t('help.moreRequestsEmpty'))) throw new Error(`die leere Liste sagt nicht „${t('help.moreRequestsEmpty')}“`);
      });
    } finally {
      window.fetch = realFetch;
      done();
      for (const r of await listSavedReports().catch(() => [])) if (!before.has(r.id)) await deleteSavedReport(r.id).catch(() => {});
    }
    await ctx.step('door', async () => {
      const token = getSessionToken();
      if (!token) throw new Error('keine Sitzung auf diesem Gerät');
      const post = async (path: string, body: unknown) => {
        const res = await fetch(apiUrl(path), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-session-token': token },
          body: JSON.stringify(body),
          signal: ctx.signal,
        });
        const j = (await res.json().catch(() => null)) as { error?: unknown } | null;
        return `${res.status} ${String(j?.error ?? '')}`.trim();
      };
      const chat = await post('/support/report', { target: { kind: 'message', name }, reasons: [], note: '', messages: [] });
      if (chat !== '410 report_stays_on_device') throw new Error(`eine Chat-Meldung bekam „${chat}“ statt „410 report_stays_on_device“`);
      const amend = await post('/support/report-amend', { ticket: 'testlauf' });
      if (!amend.startsWith('410')) throw new Error(`eine Ergänzung bekam „${amend}“ statt 410`);
      const house = await post('/support/report', { target: { kind: 'space', name }, reasons: ['testlauf'], note: '' });
      if (house !== '400 invalid_reasons') throw new Error(`eine Haus-Meldung bekam „${house}“ statt „400 invalid_reasons“ — die Tür für Häuser ist zu`);
    });
  },
});
