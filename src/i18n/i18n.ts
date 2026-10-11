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

import { Lookup } from './lookup';
import { bootStrings, bootTree } from './boot-strings';
import { fillMissingPluralForms } from './plural-fill';
import {
  keepLocaleOnDevice,
  knowsLanguage,
  loadLocale,
  loadLocaleFromBundle,
  pruneOtherLocales,
  type LocaleTree,
} from './locale-loader';
import { writeLocal, readLocal, localKey } from "@/app/lib/local-store";

export { LOCALE_CODES, knowsLanguage, isLanguageOnDevice, localeSize } from './locale-loader';

export const LANGUAGE_KEY = localKey("aregoland_language", {
  stays: "unserved",
  why: "Die eigene Sprachwahl reist zu keinem anderen eigenen Gerät; beim Kind setzt sie der Verwalter-Kanal je Gerät.",
});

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

/**
 * The choice that was made — read through the storage door, not off the raw
 * store.
 *
 * 2079: this used to be `localStorage.getItem`. That is the one read which
 * does NOT see the catch-up shelf: what the full key store refused lands there
 * (`local-store.ts`, 1445t) and only comes back into the store with
 * `restoreShelf()` — that is, after this module's body has run. The start
 * bound the language inside exactly that window, and the app then stood on the
 * first-start vocabulary for the whole session while the setting said „de".
 *
 * `readLocal` sees both: the shelf first, then the store. On its own it is not
 * enough — during the module body the shelf itself has not been read back yet
 * — but it takes away a blind spot the start has no reason to have. Whatever
 * is still wrong after that is caught by {@link ensureChosenLanguage}.
 */
function storedLanguage(): string | null {
  try {
    const stored = readLocal(LANGUAGE_KEY);
    return stored && knowsLanguage(stored) ? stored : null;
  } catch {
    return null;
  }
}

/** Steht schon eine Wahl fest? Sonst kommt beim Start die Sprachwahl. */
export function hasChosenLanguage(): boolean {
  return storedLanguage() !== null;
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
 * da ist (nachgemessen; die Spec dazu fiel im Schnitt 2870a69d). Sauber wird das nur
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
  return storedLanguage() ?? UNCHOSEN_LANGUAGE;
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
function withBootStrings(lng: string, data: LocaleTree): LocaleTree {
  const own = data.boot;
  // 1056aa: der Erst-Start-Wortschatz liegt jetzt in allen 27 Sprachen fest —
  // untergelegt wird der Satz DIESER Sprache, nicht mehr der englische.
  return { ...data, boot: { ...bootStrings(lng), ...(isNode(own) ? own : {}) } };
}

/**
 * Fehlende Zahlformen auffüllen (Card 0.26). Welche Formen die Sprache
 * nachschlägt, sagt i18next selbst — `pluralResolver` ist genau die Stelle, die
 * beim Nachschlagen gefragt wird. In `try` gekapselt: reißt es, startet die App
 * trotzdem (dass es läuft, hält `tests/plural-forms.smoke.mjs` fest).
 */
function fillPlurals(lng: string, data: LocaleTree): void {
  try {
    fillMissingPluralForms(data, i18n.pluralSuffixes(lng));
  } catch {
    // dann bleibt es beim Verhalten ohne Auffüllen
  }
}

/**
 * Ein veralteter Stand vom Gerät hält die App ohne Netz am Leben, ist nach
 * einem Update aber nicht mehr der ausgelieferte Text. Sobald das Netz da ist,
 * still nachziehen — `bindI18nStore: 'added'` lässt die Oberfläche neu malen.
 */
/**
 * Die Sprache, die gerade gewählt ist bzw. gewählt wird. Nur sie darf auf dem
 * Gerät liegen bleiben und die anderen wegräumen: kommt das Bündel einer
 * inzwischen überholten Wahl noch an, landet es nur im Speicher — sonst räumte
 * es die wirklich gewählte Sprache vom Gerät (P5-5, Aufgabe 3205).
 */
let wantedLanguage = '';

function refreshStaleLocale(lng: string): void {
  void (async () => {
    try {
      const fresh = await loadLocaleFromBundle(lng);
      fillPlurals(lng, fresh);
      if (lng === wantedLanguage) void keepLocaleOnDevice(lng, fresh);
      i18n.addResourceBundle(lng, withBootStrings(lng, fresh), true);
    } catch {
      // kein Netz — der alte Stand bleibt stehen, nächster Start versucht es wieder
    }
  })();
}

/**
 * Der Lader, den das Nachschlagewerk ruft, wenn es eine Sprache braucht — beim
 * Start und bei jedem `changeLanguage`. Deshalb funktioniert jede vorhandene
 * Aufrufstelle unverändert weiter, nur eben mit Nachladen.
 *
 * Wirft NIE: wer nichts holen kann, gibt den Erst-Start-Wortschatz zurück,
 * damit die Sprachwahl beschriftet bleibt, statt dass die App ohne jeden Text
 * dasteht. Dass es schiefging, sagt `languageLoadFailed`.
 */
async function loadLanguage(language: string): Promise<LocaleTree> {
  // Vor der ersten Wahl gibt es keine Sprachdatei — nur den
  // Erst-Start-Wortschatz, mit dem die Sprachwahl beschriftet wird.
  // Vor der Wahl: der Wortschatz in der Sprache des GERÄTS (1056aa) — der
  // Browser weiß sie längst, also ist sie sehr wohl die Sprache dieses Menschen.
  if (language === UNCHOSEN_LANGUAGE) return bootTree(deviceLanguage());
  try {
    const loaded = await loadLocale(language);
    fillPlurals(language, loaded.data);
    // Eine überholte Wahl fasst das Gerät nicht an (`wantedLanguage`).
    if (language === wantedLanguage) {
      if (loaded.source === 'bundle') void keepLocaleOnDevice(language, loaded.data);
      else void pruneOtherLocales(language);
    }
    if (loaded.stale) refreshStaleLocale(language);
    failedLanguages.delete(language);
    return withBootStrings(language, loaded.data);
  } catch {
    failedLanguages.add(language);
    return bootTree(language);
  }
}

/**
 * Letztes Netz gegen rohe Schlüsselnamen auf dem Schirm (R5). Greift nur, wenn
 * ein Text in KEINER Form da ist — im Normalfall sind die Bündel beim Bauen
 * vervollständigt. Aus `spaces.chatSend` wird „Chat send"; das ist kein guter
 * Text, aber ein lesbarer, und die Sprachausgabe liest keinen Schlüssel vor.
 */
function humanizeMissingKey(key: string, defaultValue?: string): string {
  if (typeof defaultValue === 'string' && defaultValue !== '') return defaultValue;
  const raw = key;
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
  // Vor der Wahl steht der Erst-Start-Wortschatz auf dem Schirm. Seit 1056aa ist
  // der in der Sprache des GERÄTS — also meldet das Dokument auch die, nicht
  // mehr pauschal Englisch. Sonst läse die Sprachausgabe deutschen Text mit
  // englischer Stimme (R5). `lang="boot"` wäre ohnehin eine Falschaussage.
  const raw = lng === UNCHOSEN_LANGUAGE || !lng ? deviceLanguage() : lng;
  const base = raw.split('-')[0];
  document.documentElement.lang = base;
  document.documentElement.dir = RTL_LANGUAGES.has(base) ? 'rtl' : 'ltr';
}

/**
 * Das Nachschlagewerk der App — eine Instanz, die alle Seiten teilen.
 *
 * Kein Rückfall auf eine andere Sprache: es ist nie eine zweite geladen. Die
 * Lücken sind beim Bauen aus dem Deutschen gefüllt (`locale-complete.ts`), und
 * was dann noch fehlt, macht `humanizeMissingKey` lesbar.
 */
const i18n = new Lookup();

/**
 * Steht, sobald die Start-Sprache im Speicher ist. VOR dem ersten Render
 * abwarten — sonst malt React einen Rahmen ohne Wortschatz.
 */
const START_LANGUAGE = resolveInitialLanguage();
wantedLanguage = START_LANGUAGE;

export const i18nReady: Promise<unknown> = i18n.init({
  lng: START_LANGUAGE,
  load: loadLanguage,
  parseMissingKey: humanizeMissingKey,
});

void i18nReady.then(() => applyDocumentLanguage(i18n.language));
i18n.on('languageChanged', applyDocumentLanguage);

/**
 * Sprache umstellen — lädt sie (falls nötig), merkt sie sich und räumt die
 * vorherige vom Gerät. Wirft, wenn die Sprache nicht zu holen ist; die
 * aufrufende Oberfläche sagt dann, dass es dafür einmal Internet braucht.
 */
let languageGeneration = 0;

export async function setLanguage(code: string): Promise<void> {
  if (!knowsLanguage(code)) throw new Error(`Unbekannte Sprache: ${code}`);
  // Zwei schnelle Wahlen (Französisch lädt noch, Deutsch liegt schon da): die
  // spätere gilt. Kommt das langsamere Bündel danach an, schreibt es weder die
  // gemerkte Sprache noch räumt es die gewählte vom Gerät (P5-5, Aufgabe 3205).
  const generation = ++languageGeneration;
  wantedLanguage = code;
  if (failedLanguages.has(code)) {
    // Der letzte Versuch scheiterte. i18next hält die Sprache trotzdem für
    // geladen (sie trägt seither den Erst-Start-Wortschatz) und würde beim
    // zweiten Anlauf gar nicht mehr nachfragen — „Nochmal versuchen" wäre ein
    // Knopf, der nichts versucht. `reloadResources` schickt den Lader erneut los.
    await i18n.reloadResources([code]).catch(() => {});
  }
  const previous = i18n.language;
  await i18n.changeLanguage(code);
  if (generation !== languageGeneration) return;
  if (failedLanguages.has(code)) {
    // Die Sprache steht jetzt auf einem Bündel, das nur den Erst-Start-
    // Wortschatz trägt — die App stünde in Platzhaltern da. Also zurück auf die
    // vorherige Sprache (die liegt noch im Speicher, kein Netz nötig) und dann
    // erst melden, dass es nicht ging.
    if (previous && previous !== code) {
      wantedLanguage = previous;
      await i18n.changeLanguage(previous).catch(() => {});
    }
    throw new Error(`Sprache nicht verfügbar: ${code}`);
  }
  writeLocal(LANGUAGE_KEY, code);
  void pruneOtherLocales(code);
}

/**
 * Hold what the start left behind against what was actually chosen.
 *
 * THE CASE (Support #129 and #135, two devices, cover sheet 2079). The start
 * binds the language EXACTLY ONCE — in this module's body, out of whatever the
 * store gives up in that millisecond. If that one read comes back empty, the
 * app runs on the first-start vocabulary for the rest of the session, while
 * the setting names its language and the settings screen shows it as selected.
 * The screen is then half German, half the humanised key name (`common.retry`
 * → „Retry" instead of „Erneut versuchen", measured) — and NOTHING says so.
 * Both reports found the cure by themselves: pick the same language again. It
 * works because `changeLanguage` fetches whatever the store does not hold, and
 * it survives no restart, because the start repeats the same read.
 *
 * THIS IS THAT TAP, done by the start itself. Deliberately not written as the
 * repair of ONE cause: the window can open on more than one path, and what
 * counts is the state at the end — is the app running in the chosen language
 * or not. The outcome is measured, not the path.
 *
 * If it cannot be done, that is a result and not silence: the caller says the
 * reason where it happened (**P14**, `language-start-notice.ts`).
 */
export type LanguageStartResult =
  | { state: "ok" }
  /** No choice made yet — the start shows the language chooser. */
  | { state: "unchosen" }
  /** Chosen, but not to be had; the app stands on the fallback. */
  | { state: "unavailable"; code: string };

export async function ensureChosenLanguage(): Promise<LanguageStartResult> {
  const chosen = storedLanguage();
  if (!chosen) return { state: "unchosen" };
  if (i18n.language === chosen && !failedLanguages.has(chosen)) return { state: "ok" };
  // 2213: only what the START bound is corrected here — never a language that
  // somebody has set since. The two are the same in the case this repair is
  // for (nothing else runs between the module body and this call). They come
  // apart wherever the language is set WHILE the start is still on its way:
  // then this call would arrive last and put the start's stale read back on
  // the screen, undoing a deliberate change. Measured at 2213: that is what
  // stopped the delivery for three hours — the app-lock-settings mount asks
  // for `en`, this landed behind it under load and the page stood in German.
  // Nothing is lost by it: every complete way of setting the language writes
  // the store too (`setLanguage`), so whoever moved it also moved `chosen`,
  // and the line above has already answered.
  if (i18n.language !== START_LANGUAGE) return { state: "ok" };
  try {
    await setLanguage(chosen);
    return { state: "ok" };
  } catch {
    return { state: "unavailable", code: chosen };
  }
}

export default i18n;
