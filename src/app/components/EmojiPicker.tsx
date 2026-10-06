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
import i18nDe from '@emoji-mart/data/i18n/de.json';
import Picker from '@emoji-mart/react';
import { useMemo } from 'react';
import { useTranslation } from '@/i18n/react';
import { withGermanKeywords } from '@/app/lib/emoji-keywords-de';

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
  return (
    <Picker
      data={pickerData}
      onEmojiSelect={onEmojiSelect}
      theme="dark"
      previewPosition="none"
      skinTonePosition="search"
      maxFrequentRows={2}
      // Diese zwei gehoeren ZUSAMMEN — wer das eine aendert, aendert das andere
      // mit. Fehlt `i18n`, holt emoji-mart die Beschriftungen selbst von
      // `cdn.jsdelivr.net/npm/@emoji-mart/data@latest/i18n/<locale>.json`; nur
      // `en` liegt der Bibliothek eingebaut bei. Siehe oben.
      locale="de"
      i18n={i18nDe}
    />
  );
}
