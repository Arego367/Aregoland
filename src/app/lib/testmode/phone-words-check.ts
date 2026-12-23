/**
 * 6785 — what the phone itself shows for the app, in Greek (scenario
 * `connection.notif-texts`, step `greek`): the texts the page hands over for
 * notifications, their categories in the phone's settings, the vault and
 * passkey windows and the weather widget, and the labels of the day widget. A
 * text the language file lacks would come out in German here.
 */

import i18n from '@/i18n/i18n';
import { NOTIF_TEXT_TABLE } from '@/app/lib/notif-text-table';
import { computeNotifTexts } from '@/app/lib/notif-texts';
import { drawnInGreek, noFixedWord } from '@/app/lib/testmode/greek-words';

/** In Latin letters in every language: names, the passkey and the placeholders. */
const SAME_EVERYWHERE = [/\bAregoland\b/, /\bNest\b/, /passkeys?/, /Passkeys?/, /%1\$s/, /\{\w+\}/];

const DAY_WIDGET = [
  'title', 'empty', 'updated', 'more', 'neutralEvent', 'neutralBirthday', 'neutralTask', 'neutralList',
  'entriesOne', 'entriesMany', 'nothingPlanned',
] as const;

export async function checkPhoneWords(signal: AbortSignal): Promise<void> {
  await drawnInGreek(signal, ({ host }) => {
    const pushed = computeNotifTexts() as Record<string, string | undefined>;
    const missing = Object.keys(NOTIF_TEXT_TABLE).filter((key) => !pushed[key]);
    if (missing.length) throw new Error(`auf Griechisch ohne Text: ${missing.join(', ')}`);
    const texts = [
      ...Object.values(pushed),
      ...DAY_WIDGET.map((key) => i18n.t(`day.widget.${key}`, { time: '{time}', n: '{n}' })),
    ];
    host.replaceChildren(...texts.map((text) => {
      const line = document.createElement('p');
      line.textContent = text ?? '';
      return line;
    }));
    noFixedWord('Texte des Handys', host, SAME_EVERYWHERE);
    host.replaceChildren();
  });
}
