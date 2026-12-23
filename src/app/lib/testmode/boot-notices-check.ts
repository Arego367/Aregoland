/**
 * 6785 — the notices before the start in Greek (scenario
 * `connection.boot-notices`): each is put up by the function the start calls,
 * on a start screen made for this check. No language file is asked; the
 * language is the readable copy, set to Greek for a moment and put back.
 */

import { sayOpenElsewhere } from '@/app/lib/app-instance';
import { bootNotice } from '@/app/lib/boot-notice';
import { sayBootStuck, sayRestoreFailed } from '@/app/lib/boot-stuck-notice';
import { noFixedWord } from '@/app/lib/testmode/greek-words';
import { showVaultFailure } from '@/app/lib/vault/boot-failure';
import i18n, { hasChosenLanguage } from '@/i18n/i18n';

const COPY = 'aregoland_boot_language';
const nothing = () => {};

const NOTICES: ReadonlyArray<readonly [name: string, buttons: number, show: () => void]> = [
  ['Schlüssel beschädigt', 1, () => showVaultFailure('header_unreadable')],
  ['Schlüssel fehlt', 1, () => showVaultFailure('header_missing')],
  ['Schlüssel verändert', 1, () => showVaultFailure('header_tampered')],
  ['kein Schlüssel passt', 1, () => showVaultFailure('locked')],
  ['Speicher voll', 1, () => showVaultFailure('storage_full')],
  ['keine Verschlüsselung', 0, () => showVaultFailure('no_crypto')],
  ['Start nicht fertig', 1, sayBootStuck],
  ['Rückholung gescheitert', 2, () => sayRestoreFailed(nothing)],
  ['anderes Fenster', 1, () => sayOpenElsewhere(nothing)],
];

export function checkNoticeWords(signal: AbortSignal): void {
  if (document.getElementById('boot-splash')) throw new Error('der Start-Schirm steht noch — nichts geprüft');
  const before = localStorage.getItem(COPY);
  const splash = document.createElement('div');
  splash.id = 'boot-splash';
  splash.style.cssText = 'position:fixed;left:-10000px;top:0;width:320px;';
  splash.setAttribute('aria-hidden', 'true');
  splash.innerHTML = '<div id="boot-alert"></div><div id="boot-act"></div>';
  try {
    signal.throwIfAborted();
    document.body.append(splash);
    localStorage.setItem(COPY, 'el');
    for (const [name, buttons, show] of NOTICES) {
      splash.querySelectorAll('div').forEach((part) => part.replaceChildren());
      show();
      noFixedWord(name, splash, [/\bAregoland\b/]);
      const alert = splash.querySelector<HTMLElement>('#boot-alert')!;
      if (alert.lang !== 'el' || alert.querySelectorAll('p').length !== 2) throw new Error(`${name}: Titel und Satz stehen nicht auf Griechisch da`);
      const got = splash.querySelectorAll('button').length;
      if (got !== buttons) throw new Error(`${name}: ${got} statt ${buttons} Knöpfe`);
    }
  } finally {
    splash.remove();
    if (before === null) localStorage.removeItem(COPY);
    else localStorage.setItem(COPY, before);
  }
}

/** What a notice would speak on this device's next start. */
export function checkLanguageCopy(): void {
  if (!hasChosenLanguage()) return;
  const { language } = bootNotice();
  if (language !== i18n.language) throw new Error(`die App spricht „${i18n.language}“, eine Meldung vor dem Start spräche „${language}“`);
}
