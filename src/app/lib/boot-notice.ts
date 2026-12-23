/**
 * The notices before the start in the person's language (6785, card 0 0.30):
 * the device's data does not open, the restore failed, the start did not
 * finish, Aregoland is open in another window. They stand when there may be no
 * language file, no network and no open vault, so their words lie in the start
 * bundle, in all 27 languages (`src/i18n/boot-notices.json`; the first two
 * entries of the PC app's tray menu read the same file). Not in
 * `boot-strings.ts`, which is for the language choice alone.
 *
 * The language: the one chosen in the app, from its readable copy
 * (`aregoland_boot_language`), else the device's, else English.
 *
 * Imports nothing that reads the store: this runs before the restore.
 */

import table from '@/i18n/boot-notices.json';
import { matchDeviceLanguage } from '@/i18n/device-language';

export type BootNoticeTexts = (typeof table)['en'];

const known = (code: string): code is keyof typeof table => Object.prototype.hasOwnProperty.call(table, code);

function bootLanguage(): keyof typeof table {
  try {
    const chosen = localStorage.getItem('aregoland_boot_language');
    if (chosen && known(chosen)) return chosen;
  } catch { /* no store: the device's language */ }
  const device = matchDeviceLanguage(known);
  return known(device) ? device : 'en';
}

export function bootNotice(): { language: string; texts: BootNoticeTexts } {
  const language = bootLanguage();
  return { language, texts: table[language] };
}
