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
 */
import data from '@emoji-mart/data';
import Picker from '@emoji-mart/react';

interface EmojiPickerProps {
  /** Aufruf mit dem gewaehlten Emoji (emoji-mart reicht ein Objekt mit `native`). */
  onEmojiSelect: (emoji: { native: string }) => void;
}

export default function EmojiPicker({ onEmojiSelect }: EmojiPickerProps) {
  return (
    <Picker
      data={data}
      onEmojiSelect={onEmojiSelect}
      theme="dark"
      previewPosition="none"
      skinTonePosition="search"
      maxFrequentRows={2}
      locale="de"
    />
  );
}
