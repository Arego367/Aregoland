/**
 * Sprachen — EINE wird geladen, nicht 27 (Card 0.30).
 *
 * Früher importierte diese Datei jede `locales/*.json` statisch. Damit lag
 * jede Sprache im Haupt-Stück des Bündels: jeder Nutzer lud beim ersten Start
 * und nach jedem Update ~13,5 MB vorab, davon 26 Sprachen, die er nie sieht —
 * und der Bau brach reihenweise an der Vorrats-Grenze des Service Workers ab.
 *
 * Jetzt hält `locales.generated.ts` je Sprache einen dynamischen Import (der
 * Ordner wird beim Bauen ausgelesen — eine neue Sprachdatei läuft ohne
 * Code-Änderung mit). Geladen wird genau die eingestellte Sprache; der Lader
 * legt sie aufs Gerät, damit sie ohne Netz bleibt (locale-loader.ts).
 *
 * Was daran hängt:
 *   * KEIN Rückfall auf Deutsch mehr — es ist keine zweite Sprache im
 *     Speicher, auf die man zurückfallen könnte. Die Lücken der Übersetzungen
 *     werden beim BAUEN aus dem Deutschen gefüllt (locale-complete.ts), sodass
 *     jedes Bündel für sich vollständig ist.
 *   * `parseMissingKeyHandler` als letztes Netz: fehlt ein Schlüssel doch,
 *     steht nie sein roher Name auf dem Schirm (R5 — die Sprachausgabe läse
 *     ihn sonst vor).
 *   * Der Erst-Start-Wortschatz (boot-strings.ts) liegt fest im Bündel; ohne
 *     ihn wäre die Sprachwahl vor der ersten Wahl unbeschriftet.
 *
 * Wer rendert, wartet auf {@link i18nReady} — sonst malt der erste Rahmen mit
 * leerem Wortschatz.
 */

import i18n from 'i18next';
import type { BackendModule, ReadCallback } from 'i18next';
import { initReactI18next } from 'react-i18next';

import { BOOT_STRINGS } from './boot-strings';
import { fillMissingPluralForms } from './plural-fill';
import {
  LOCALE_CODES,
  keepLocaleOnDevice,
  knowsLanguage,
  loadLocale,
  loadLocaleFromBundle,
  pruneOtherLocales,
  type LocaleTree,
} from './locale-loader';

export { LOCALE_CODES, knowsLanguage, isLanguageOnDevice, localeSize } from './locale-loader';

/** Sprache, in der die App startet, wenn nichts eingestellt ist. */
const DEFAULT_LANGUAGE = 'de';

function resolveInitialLanguage(): string {
  try {
    if (typeof localStorage === 'undefined') return DEFAULT_LANGUAGE;
    const stored = localStorage.getItem('aregoland_language');
    if (stored && knowsLanguage(stored)) return stored;
  } catch {
    // localStorage kann in Privacy-Modi/SSR fehlen
  }
  return DEFAULT_LANGUAGE;
}

/** Sprachen, deren Datei nicht zu holen war (kein Netz, nie geladen). */
const failedLanguages = new Set<string>();

/** Hat das Laden dieser Sprache versagt? Die Oberfläche muss das sagen dürfen. */
export function languageLoadFailed(code: string): boolean {
  return failedLanguages.has(code);
}

function isNode(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Erst-Start-Wortschatz unter die geladene Sprache legen. Die Sprachdatei
 * gewinnt: bringt sie eigene `boot.*`-Texte mit, bleiben die stehen.
 */
function withBootStrings(data: LocaleTree): LocaleTree {
  const own = data.boot;
  return { ...data, boot: { ...BOOT_STRINGS.boot, ...(isNode(own) ? own : {}) } };
}

/**
 * Fehlende Zahlformen auffüllen (Card 0.26). Welche Formen die Sprache
 * nachschlägt, sagt i18next selbst — `pluralResolver` ist genau die Stelle, die
 * beim Nachschlagen gefragt wird. In `try` gekapselt: reißt es, startet die App
 * trotzdem (dass es läuft, hält `tests/plural-forms.smoke.mjs` fest).
 */
function fillPlurals(lng: string, data: LocaleTree): void {
  try {
    const { pluralResolver } = i18n.services as { pluralResolver?: { getSuffixes(lng: string): string[] } };
    const suffixes = pluralResolver?.getSuffixes(lng);
    if (Array.isArray(suffixes)) fillMissingPluralForms(data, suffixes);
  } catch {
    // dann bleibt es beim Verhalten ohne Auffüllen
  }
}

/**
 * Ein veralteter Stand vom Gerät hält die App ohne Netz am Leben, ist nach
 * einem Update aber nicht mehr der ausgelieferte Text. Sobald das Netz da ist,
 * still nachziehen — `bindI18nStore: 'added'` lässt die Oberfläche neu malen.
 */
function refreshStaleLocale(lng: string): void {
  void (async () => {
    try {
      const fresh = await loadLocaleFromBundle(lng);
      fillPlurals(lng, fresh);
      void keepLocaleOnDevice(lng, fresh);
      i18n.addResourceBundle(lng, 'translation', withBootStrings(fresh), true, true);
    } catch {
      // kein Netz — der alte Stand bleibt stehen, nächster Start versucht es wieder
    }
  })();
}

/**
 * Der Lader, den i18next fragt, wenn es eine Sprache braucht — beim Start und
 * bei jedem `changeLanguage`. Deshalb funktioniert jede vorhandene Aufrufstelle
 * unverändert weiter, nur eben mit Nachladen.
 */
const localeBackend: BackendModule = {
  type: 'backend',
  init: () => {},
  read: (language: string, _namespace: string, callback: ReadCallback) => {
    void (async () => {
      try {
        const loaded = await loadLocale(language);
        fillPlurals(language, loaded.data);
        if (loaded.source === 'bundle') void keepLocaleOnDevice(language, loaded.data);
        else void pruneOtherLocales(language);
        if (loaded.stale) refreshStaleLocale(language);
        failedLanguages.delete(language);
        callback(null, withBootStrings(loaded.data));
      } catch {
        // Kein Fehler an i18next zurück, sondern der Erst-Start-Wortschatz:
        // damit bleibt die Sprachwahl beschriftet, statt dass die App ohne
        // jeden Text dasteht. Dass es schiefging, sagt `languageLoadFailed`.
        failedLanguages.add(language);
        callback(null, { ...BOOT_STRINGS });
      }
    })();
  },
};

/**
 * Letztes Netz gegen rohe Schlüsselnamen auf dem Schirm (R5). Greift nur, wenn
 * ein Text in KEINER Form da ist — im Normalfall sind die Bündel beim Bauen
 * vervollständigt. Aus `spaces.chatSend` wird „Chat send"; das ist kein guter
 * Text, aber ein lesbarer, und die Sprachausgabe liest keinen Schlüssel vor.
 */
function humanizeMissingKey(key: string | string[], defaultValue?: string): string {
  if (typeof defaultValue === 'string' && defaultValue !== '') return defaultValue;
  const raw = Array.isArray(key) ? (key[key.length - 1] ?? '') : key;
  const last = raw.split('.').pop() ?? raw;
  const base = last.replace(/_(zero|one|two|few|many|other)$/, '');
  const words = base
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .trim()
    .toLowerCase();
  if (words === '') return raw;
  return words.charAt(0).toUpperCase() + words.slice(1);
}

// EAA/WCAG 3.1.1 + 1.3.2: <html lang> muss die aktive Sprache nennen, und
// RTL-Sprachen (Arabisch) brauchen dir="rtl", sonst lesen Screenreader die
// falsche Sprache und das Layout spiegelt nicht.
const RTL_LANGUAGES = new Set(['ar']);

function applyDocumentLanguage(lng: string): void {
  if (typeof document === 'undefined') return;
  const base = (lng || DEFAULT_LANGUAGE).split('-')[0];
  document.documentElement.lang = base;
  document.documentElement.dir = RTL_LANGUAGES.has(base) ? 'rtl' : 'ltr';
}

/**
 * Steht, sobald die Start-Sprache im Speicher ist. VOR dem ersten Render
 * abwarten — sonst malt React einen Rahmen ohne Wortschatz.
 */
export const i18nReady: Promise<unknown> = i18n
  .use(localeBackend)
  .use(initReactI18next)
  .init({
    lng: resolveInitialLanguage(),
    // Kein Rückfall auf eine andere Sprache: es ist keine zweite geladen.
    // Die Lücken sind beim Bauen gefüllt (locale-complete.ts).
    fallbackLng: false,
    // Nur den Code selbst laden, keine Regional-Varianten (`de-DE` → `de`):
    // unsere Dateien heißen wie die Codes, jeder Zusatzversuch wäre ein
    // Nachladen ins Leere.
    load: 'currentOnly',
    supportedLngs: LOCALE_CODES,
    interpolation: {
      escapeValue: false,
    },
    react: {
      // Kein Suspense: die App hat dafür keine Auffang-Grenze, und der Start
      // wartet ohnehin auf `i18nReady`.
      useSuspense: false,
      // Damit ein still nachgezogenes Bündel (refreshStaleLocale) auch ankommt.
      bindI18nStore: 'added',
    },
    parseMissingKeyHandler: humanizeMissingKey,
  });

void i18nReady.then(() => applyDocumentLanguage(i18n.language));
i18n.on('languageChanged', applyDocumentLanguage);

/**
 * Sprache umstellen — lädt sie (falls nötig), merkt sie sich und räumt die
 * vorherige vom Gerät. Wirft, wenn die Sprache nicht zu holen ist; die
 * aufrufende Oberfläche sagt dann, dass es dafür einmal Internet braucht.
 */
export async function setLanguage(code: string): Promise<void> {
  if (!knowsLanguage(code)) throw new Error(`Unbekannte Sprache: ${code}`);
  await i18n.changeLanguage(code);
  if (failedLanguages.has(code)) throw new Error(`Sprache nicht verfügbar: ${code}`);
  try {
    localStorage.setItem('aregoland_language', code);
  } catch {
    // ohne localStorage bleibt die Wahl nur für diese Sitzung
  }
  void pruneOtherLocales(code);
}

export default i18n;
