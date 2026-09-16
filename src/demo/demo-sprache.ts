/**
 * Die Sprache der Demo: ablegen UND den laufenden Wortschatz umstellen
 * (Deckblatt 1703ae). Die Begründung, warum es beide Hälften braucht, steht an
 * der einzigen Aufrufstelle, `startDemoMode` in `demo-boot.ts`.
 *
 * WARUM EINE EIGENE DATEI. Bis 1966 holte `demo-boot.ts` den Speicher und den
 * Wortschatz selbst per `import()`. Beide Module hängen aber ohnehin statisch
 * am Start (Stück `unterbau`), das Nachladen dort war also wirkungslos — und
 * genau diese Form hält der Bau-Wächter an (`startTuerenPruefen` in
 * `vite.config.ts`): ein `import()` von außerhalb der Start-Kette auf ein Modul,
 * das an ihr hängt, ist der Abdruck einer zurückgerutschten Tür. Eine Ausnahme
 * für den Demo-Ordner wäre ein Loch, das still mitwächst.
 *
 * Diese Datei selbst hängt NICHT am Start: `demo-boot.ts` lädt sie nach, und
 * zwar erst hinter der Trennung. Ihre Importe sind darum statisch — ausgewertet
 * werden sie in dem Moment, in dem sie geholt wird, und das ist derselbe Moment
 * wie vorher beim `import()`.
 */
import { writeLocal } from "@/app/lib/local-store";
// Der Schlüssel kommt aus `i18n.ts` selbst (1685: dort steht, ob die Sprachwahl
// reist).
import i18n, { setLanguage, LANGUAGE_KEY } from "@/i18n/i18n";

export async function stelleDemoSpracheUm(): Promise<void> {
  if (!writeLocal(LANGUAGE_KEY, "de")) {
    throw new Error("Die Sprache der Demo ließ sich nicht ablegen.");
  }
  if (i18n.language !== "de") await setLanguage("de");
}
