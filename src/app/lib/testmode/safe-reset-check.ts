/**
 * 6660 — „Auf sichere Einstellungen zurücksetzen" (card 2 2.4.52), run by
 * `connection.safe-reset`: the real group, dialog and order of the reset, with
 * stand-in switches that only note what they are told. The device's own stay
 * as they are: they travel to the own devices, and notifications off ends the
 * push subscription. The switches themselves on a real child account: by hand
 * (P220).
 */

import { createElement } from 'react';
import { flushSync } from 'react-dom';
import i18n from '@/i18n/i18n';
import { isChildAccount, isChildLocked } from '@/app/lib/child-lock';
import { resetToSafeChildDefaults, type SafeResetSwitches } from '@/app/lib/child-safe-defaults';
import { PUSH_TRIGGER_KEYS } from '@/app/lib/push-triggers';
import { probeRoot } from '@/app/lib/testmode/probe-root';

const t = (k: string, o?: Record<string, unknown>) => i18n.t(k, o) as string;

/** Stand-ins at an age level; `said` holds every order in turn. */
function standIns(level: number, confirmed: boolean): { switches: SafeResetSwitches; said: Array<[string, unknown]> } {
  const said: Array<[string, unknown]> = [];
  const note = (what: string) => (v?: unknown) => { said.push([what, v]); };
  return {
    said,
    switches: {
      level: () => level, notif: note('notif'), notifChanged: note('notifChanged'), content: note('content'), triggers: note('triggers'),
      strangerMessages: note('messages'), strangerCalls: note('calls'),
      // A server takes a moment: without it the spinner is never drawn (6942).
      requests: async (p, which) => { said.push([`requests-${which}`, p]); await new Promise((ok) => setTimeout(ok, 150)); return confirmed; },
    },
  };
}

/** Everything the reset must throw, whatever the order; `requests`: from 12 only. */
function mustBeSafe(said: Array<[string, unknown]>, requests: boolean): void {
  const got = new Map(said);
  const notif = got.get('notif') as Record<string, unknown> | undefined;
  for (const k of ['push', 'messages', 'calls', 'sounds']) if (notif?.[k] !== false) throw new Error(`Benachrichtigungen: „${k}" bleibt ${String(notif?.[k])}`);
  const told = said.findIndex(([w]) => w === 'notifChanged');
  if (told < said.findIndex(([w]) => w === 'notif')) throw new Error('die App erfährt nicht, dass die Benachrichtigungen aus sind');
  const content = got.get('content') as { caller_name?: unknown; chat_preview?: unknown } | undefined;
  if (content?.caller_name !== false || content?.chat_preview !== 'none') throw new Error(`die Benachrichtigung verrät noch etwas: ${JSON.stringify(content ?? null)}`);
  const triggers = got.get('triggers') as Record<string, unknown> | undefined;
  const on = PUSH_TRIGGER_KEYS.filter((k) => triggers?.[k] !== false);
  if (on.length) throw new Error(`Auslöser bleiben an: ${on.join(', ')}`);
  for (const [what, name] of [['messages', 'Nachrichten'], ['calls', 'Anrufe']]) if (got.get(what) !== 'block') throw new Error(`${name} von Unbekannten bleiben an`);
  for (const which of ['house', 'link']) {
    const p = got.get(`requests-${which}`);
    if (requests && p !== 'block') throw new Error(`Kontakt-Anfragen (${which}) bleiben an`);
    if (!requests && p !== undefined) throw new Error(`unter 12 werden Kontakt-Anfragen (${which}) gesperrt, der Verwalter sähe sie nie`);
  }
}

/** Whoever opens „Kontakte": the group „Schutz" only for a child from 12. */
export async function safeResetPlace(signal: AbortSignal): Promise<void> {
  const { default: MenschenSettingsTab } = await import('@/app/components/settings/MenschenSettingsTab');
  const { host, root, done } = probeRoot(signal, 'position:fixed;left:-10000px;top:0;width:390px;height:844px;visibility:hidden');
  const noop = () => {};
  try {
    flushSync(() => root.render(createElement(MenschenSettingsTab, { page: 'kontakte', onBack: noop, onOpenProfile: noop, onOpenQRCode: noop, onOpenSettings: noop, t })));
    const there = !!host.querySelector('[data-child-safe-reset]');
    const want = isChildAccount() && !isChildLocked();
    if (there !== want) throw new Error(want ? 'ein Kind ab 12 findet das Zurücksetzen nicht unter „Kontakte"' : 'das Zurücksetzen steht bei jemandem, der kein Kind ab 12 ist');
  } finally {
    done();
  }
}

/** The group on its own; `tap` finds a button of the page or the dialog by its words. */
async function withGroup(signal: AbortSignal, level: number, confirmed: boolean, act: (g: {
  said: Array<[string, unknown]>; results: Array<[string, boolean]>; tap(key: string): Promise<void>; dialog(): HTMLElement | null; until(ok: () => boolean): Promise<boolean>;
}) => Promise<void>): Promise<void> {
  const { default: ChildSafeDefaultsSection } = await import('@/app/components/settings/ChildSafeDefaultsSection');
  const { host, root, done } = probeRoot(signal, 'position:fixed;left:0;top:0;width:360px;z-index:1');
  const { switches, said } = standIns(level, confirmed);
  const results: Array<[string, boolean]> = [];
  const dialog = () => document.querySelector<HTMLElement>('[role="alertdialog"]');
  const until = async (ok: () => boolean) => {
    for (const stop = Date.now() + 8_000; Date.now() < stop && !signal.aborted;) {
      if (ok()) return true;
      await new Promise((r) => setTimeout(r, 50));
    }
    return ok();
  };
  const find = (key: string) => [...(dialog() ?? host).querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === t(key));
  try {
    flushSync(() => root.render(createElement(ChildSafeDefaultsSection, { t, switches, onResult: (msg, isError) => { results.push([msg, isError]); } })));
    await act({
      said, results, dialog, until,
      async tap(key) {
        if (!await until(() => !!find(key))) throw new Error(`der Knopf „${t(key)}" fehlt`);
        find(key)!.click();
      },
    });
  } finally {
    done();
  }
}

/** The dialog says what changes; „Abbrechen" throws nothing. */
export function safeResetCancel(signal: AbortSignal): Promise<void> {
  return withGroup(signal, 12, true, async (g) => {
    await g.tap('settings.childSafeResetTitle');
    if (!await g.until(() => !!g.dialog()?.textContent?.includes(t('settings.childSafeResetConfirmWhat')))) throw new Error('der Dialog sagt nicht, was sich ändert');
    await g.tap('common.cancel');
    if (!await g.until(() => !g.dialog())) throw new Error('„Abbrechen" schließt den Dialog nicht');
    if (g.said.length || g.results.length) throw new Error(`trotz „Abbrechen" wurde umgeschaltet: ${g.said.map(([w]) => w).join(', ')}`);
  });
}

/** „Ja, zurücksetzen" throws every switch; `confirmed` false: the server was not reached, and the group says so. */
export function safeResetTap(signal: AbortSignal, confirmed: boolean): Promise<void> {
  return withGroup(signal, 12, confirmed, async (g) => {
    await g.tap('settings.childSafeResetTitle');
    await g.tap('settings.childSafeResetConfirmBtn');
    // 6942: from the spinner on the question must not come back, not even while the dialog fades out.
    let ran = false;
    let askedAgain = false;
    const watch = new MutationObserver(() => {
      const text = g.dialog()?.textContent ?? '';
      if (text.includes(t('settings.childSafeResetRunning'))) ran = true;
      else if (ran && text.includes(t('settings.childSafeResetConfirmBtn'))) askedAgain = true;
    });
    if (g.dialog()?.textContent?.includes(t('settings.childSafeResetRunning'))) ran = true;
    watch.observe(document.body, { childList: true, subtree: true, characterData: true });
    try {
      if (!await g.until(() => g.results.length > 0 && !g.dialog())) throw new Error('nach „Ja, zurücksetzen" bleibt der Dialog stehen');
    } finally {
      watch.disconnect();
    }
    if (!ran) throw new Error('während des Zurücksetzens dreht sich nichts');
    if (askedAgain) throw new Error('beim Schließen steht die Frage „Ja, zurücksetzen" noch einmal da');
    mustBeSafe(g.said, true);
    const [msg, isError] = g.results[0];
    const want = t(confirmed ? 'settings.childSafeResetDone' : 'settings.childSafeResetPartial');
    if (msg !== want || isError === confirmed) throw new Error(`gemeldet wird „${msg}" statt „${want}"`);
  });
}

/** Below 12 a stranger's request goes to the guardian: the reset leaves both request switches alone. */
export async function safeResetYoung(): Promise<void> {
  for (const level of [0, 6]) {
    const { switches, said } = standIns(level, true);
    await resetToSafeChildDefaults(switches);
    mustBeSafe(said, false);
  }
}
