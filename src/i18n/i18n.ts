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

const LANGUAGE_KEY = 'aregoland_language';

/**
 * Zustand „noch keine Sprache gewählt" — der allererste Start.
 *
 * Bewusst KEIN echter Sprachcode: mit `en` würde die App die englische
 * Sprachdatei laden, nur um die Sprachwahl zu beschriften — genau das
 * Zusatz-Bündel, das niemand haben soll. Unter diesem Code liegt allein der
 * Erst-Start-Wortschatz (boot-strings.ts), und der steckt schon im Bündel.
 */
export const UNCHOSEN_LANGUAGE = 'boot';

/** Sprachcode, in dem der Erst-Start-Wortschatz geschrieben ist (fürs Dokument). */
const BOOT_TEXT_LANGUAGE = 'en';

/**
 * Geräte-Sprachen, die auf einen unserer Codes zeigen, aber anders heißen.
 * Norwegisch meldet sich als `nb`/`nn` (Bokmål/Nynorsk); unsere Datei heißt
 * `no`. Ohne diese Zuordnung landete jedes norwegische Gerät auf Englisch.
 */
const DEVICE_LANGUAGE_ALIASES: Record<string, string> = { nb: 'no', nn: 'no' };

/** Steht schon eine Wahl fest? Sonst kommt beim Start die Sprachwahl. */
export function hasChosenLanguage(): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    const stored = localStorage.getItem(LANGUAGE_KEY);
    return !!stored && knowsLanguage(stored);
  } catch {
    return false;
  }
}

/**
 * Welche Sprache das GERÄT eingestellt hat — die Vorauswahl der Sprachwahl.
 * Kommt aus dem Browser/der Hülle selbst: kein Server, keine Ortung, nichts
 * über die Leitung. Ist die Geräte-Sprache keine unserer 27, ist Englisch der
 * Notnagel (die Sprachwahl steht ohnehin in Englisch da).
 */
export function deviceLanguage(): string {
  const tags: string[] = [];
  if (typeof navigator !== 'undefined') {
    if (Array.isArray(navigator.languages)) tags.push(...navigator.languages);
    if (navigator.language) tags.push(navigator.language);
  }
  for (const tag of tags) {
    if (typeof tag !== 'string' || tag === '') continue;
    const base = tag.toLowerCase().split('-')[0];
    const code = DEVICE_LANGUAGE_ALIASES[base] ?? base;
    if (knowsLanguage(code)) return code;
  }
  return BOOT_TEXT_LANGUAGE;
}

/**
 * Ein gescheitertes Laden lässt sich in DERSELBEN Sitzung nicht wiederholen.
 * Der Browser merkt sich einen gescheiterten dynamischen Import: jeder weitere
 * Versuch auf dieselbe Datei scheitert erneut — auch wenn das Netz längst wieder
 * da ist (nachgemessen, `tests/language-setup.spec.ts`). Sauber wird das nur
 * durch einen frischen Start. Damit der Nutzer dabei nicht seine Wahl verliert,
 * wird sie kurz gemerkt — nur für diese Sitzung, nicht dauerhaft: sie ist ja
 * noch nicht eingelöst.
 */
const PENDING_KEY = 'aregoland_language_pending';
let lastAttempt: string | null = null;

/** Wunsch für den nächsten Start merken (vor einem Neuladen zum Wiederholen). */
export function rememberPendingLanguage(code: string): void {
  try {
    sessionStorage.setItem(PENDING_KEY, code);
  } catch {
    // ohne sessionStorage geht die Wahl beim Neuladen verloren — kein Beinbruch
  }
}

/** Gemerkten Wunsch holen UND löschen (er wird jetzt eingelöst oder verworfen). */
export function takePendingLanguage(): string | null {
  try {
    const code = sessionStorage.getItem(PENDING_KEY);
    sessionStorage.removeItem(PENDING_KEY);
    if (code && knowsLanguage(code)) {
      lastAttempt = code;
      return code;
    }
  } catch {
    // kein sessionStorage
  }
  return null;
}

/**
 * Vorauswahl der Sprachwahl: der letzte Versuch (falls einer scheiterte), sonst
 * die Sprache des Geräts.
 */
export function preferredLanguage(): string {
  return lastAttempt && knowsLanguage(lastAttempt) ? lastAttempt : deviceLanguage();
}

function resolveInitialLanguage(): string {
  try {
    if (typeof localStorage === 'undefined') return UNCHOSEN_LANGUAGE;
    const stored = localStorage.getItem(LANGUAGE_KEY);
    if (stored && knowsLanguage(stored)) return stored;
  } catch {
    // localStorage kann in Privacy-Modi/SSR fehlen
  }
  return UNCHOSEN_LANGUAGE;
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
      // Vor der ersten Wahl gibt es keine Sprachdatei — nur den
      // Erst-Start-Wortschatz, mit dem die Sprachwahl beschriftet wird.
      if (language === UNCHOSEN_LANGUAGE) {
        callback(null, { ...BOOT_STRINGS });
        return;
      }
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
  // Vor der Wahl steht der Erst-Start-Wortschatz auf dem Schirm, und der ist
  // englisch — `lang="boot"` wäre eine Falschaussage gegenüber der Sprachausgabe.
  const raw = lng === UNCHOSEN_LANGUAGE || !lng ? BOOT_TEXT_LANGUAGE : lng;
  const base = raw.split('-')[0];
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
    supportedLngs: [...LOCALE_CODES, UNCHOSEN_LANGUAGE],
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
  if (failedLanguages.has(code)) {
    // Der letzte Versuch scheiterte. i18next hält die Sprache trotzdem für
    // geladen (sie trägt seither den Erst-Start-Wortschatz) und würde beim
    // zweiten Anlauf gar nicht mehr nachfragen — „Nochmal versuchen" wäre ein
    // Knopf, der nichts versucht. `reloadResources` schickt den Lader erneut los.
    await i18n.reloadResources([code]).catch(() => {});
  }
  const previous = i18n.language;
  await i18n.changeLanguage(code);
  if (failedLanguages.has(code)) {
    // Die Sprache steht jetzt auf einem Bündel, das nur den Erst-Start-
    // Wortschatz trägt — die App stünde in Platzhaltern da. Also zurück auf die
    // vorherige Sprache (die liegt noch im Speicher, kein Netz nötig) und dann
    // erst melden, dass es nicht ging.
    if (previous && previous !== code) await i18n.changeLanguage(previous).catch(() => {});
    throw new Error(`Sprache nicht verfügbar: ${code}`);
  }
  try {
    localStorage.setItem(LANGUAGE_KEY, code);
  } catch {
    // ohne localStorage bleibt die Wahl nur für diese Sitzung
  }
  void pruneOtherLocales(code);
}

export default i18n;
