/**
 * Emoji-Waehler — eigenes Modul, damit `emoji-mart` samt seiner Emoji-Datenbank
 * (`@emoji-mart/data`, gut 400 KB reines JSON) NICHT im Start-Buendel liegt.
 * Beides wird erst geholt, wenn der Nutzer den Smiley-Knopf antippt; wer nie
 * einen Emoji sucht, laedt es nie. Geladen wird dieses Modul ueber `lazy()` in
 * ChatScreen.tsx.
 *
 * Die Datenbank MUSS hier drin importiert werden, nicht beim Aufrufer: bliebe
 * `import data from '@emoji-mart/data'` in ChatScreen stehen, laege das JSON
 * weiter im Start-Buendel und der Umbau brächte nichts.
 *
 * emoji-mart holt alles, was es nicht mitbekommt, von `cdn.jsdelivr.net` nach —
 * die Emoji-Datenbank, die Beschriftungen und (nur bei Bild-Emojis) die
 * Bild-Kacheln. Darum bekommt der Waehler hier BEIDE Datei-Teile mitgegeben
 * (`data` + `i18n`), und `set` bleibt unangetastet auf dem Standard `native`:
 * damit zeichnet das Geraet die Emojis als Schriftzeichen und holt keine
 * Bilder. Wer `set` auf `apple`/`twitter`/… stellt, macht die dritte Tuer nach
 * draussen wieder auf (R7). Alle drei Wege sind in
 * tests/emoji-picker-offline.spec.ts zugehalten: dort wird jede Anfrage an
 * einen fremden Host geblockt, und der Waehler muss trotzdem vollstaendig sein.
 */
import data from '@emoji-mart/data';
import type { EmojiMartData } from '@emoji-mart/data';
import i18nAr from '@emoji-mart/data/i18n/ar.json';
import i18nCs from '@emoji-mart/data/i18n/cs.json';
import i18nDe from '@emoji-mart/data/i18n/de.json';
import i18nEn from '@emoji-mart/data/i18n/en.json';
import i18nEs from '@emoji-mart/data/i18n/es.json';
import i18nFi from '@emoji-mart/data/i18n/fi.json';
import i18nFr from '@emoji-mart/data/i18n/fr.json';
import i18nIt from '@emoji-mart/data/i18n/it.json';
import i18nNl from '@emoji-mart/data/i18n/nl.json';
import i18nPl from '@emoji-mart/data/i18n/pl.json';
import i18nPt from '@emoji-mart/data/i18n/pt.json';
import i18nRu from '@emoji-mart/data/i18n/ru.json';
import i18nUk from '@emoji-mart/data/i18n/uk.json';
import Picker from '@emoji-mart/react';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from '@/i18n/react';
import { withGermanKeywords } from '@/app/lib/emoji-keywords-de';

/**
 * The emoji-mart label files for the app languages emoji-mart has (13 of the
 * app's 27). Every other app language gets the English labels — `en` here too
 * comes from the package, so no language ever falls through to the CDN.
 * Each file is under 1 KB and lands in this lazily loaded chunk only.
 */
const PICKER_I18N: Readonly<Record<string, unknown>> = {
  ar: i18nAr, cs: i18nCs, de: i18nDe, en: i18nEn, es: i18nEs, fi: i18nFi,
  fr: i18nFr, it: i18nIt, nl: i18nNl, pl: i18nPl, pt: i18nPt, ru: i18nRu,
  uk: i18nUk,
};

/** The theme the app shows right now: the `dark` class on `<html>` (theme.ts). */
function htmlTheme(): 'dark' | 'light' {
  return document.documentElement.classList.contains('dark') ? 'dark' : 'light';
}

/** Follows `<html>`'s dark/light class, also when it flips while the picker is open. */
function useHtmlTheme(): 'dark' | 'light' {
  const [theme, setTheme] = useState(htmlTheme);
  useEffect(() => {
    const observer = new MutationObserver(() => setTheme(htmlTheme()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);
  return theme;
}

interface EmojiPickerProps {
  /** Aufruf mit dem gewaehlten Emoji (emoji-mart reicht ein Objekt mit `native`). */
  onEmojiSelect: (emoji: { native: string }) => void;
}

export default function EmojiPicker({ onEmojiSelect }: EmojiPickerProps) {
  const { i18n } = useTranslation();
  const language = i18n.language;
  // German search words on top of the English ones, only for German. Note:
  // emoji-mart keeps the data of its FIRST mount for the whole session.
  const pickerData = useMemo(() => withGermanKeywords(
    // The package's typings declare no default export; the JSON is this shape.
    data as unknown as EmojiMartData,
    language,
  ), [language]);
  const base = (language || 'en').split('-')[0];
  const locale = base in PICKER_I18N ? base : 'en';
  const theme = useHtmlTheme();
  return (
    <Picker
      // emoji-mart reads locale and theme once when it mounts: a new value
      // mounts a new picker.
      key={`${locale}-${theme}`}
      data={pickerData}
      onEmojiSelect={onEmojiSelect}
      theme={theme}
      previewPosition="none"
      skinTonePosition="search"
      maxFrequentRows={2}
      // Diese zwei gehoeren ZUSAMMEN — wer das eine aendert, aendert das andere
      // mit. Fehlt `i18n`, holt emoji-mart die Beschriftungen selbst von
      // `cdn.jsdelivr.net/npm/@emoji-mart/data@latest/i18n/<locale>.json`; nur
      // `en` liegt der Bibliothek eingebaut bei. Siehe oben.
      locale={locale}
      i18n={PICKER_I18N[locale]}
    />
  );
}
