/**
 * Entwurfs-Einstieg (Deckblatt 1327) — steht NEBEN der App, nicht darin.
 *
 * Aufgerufen wird das hier ausschließlich aus `main.tsx`, wenn in der Adresse
 * `?entwurf=stundenplan` steht. Dann startet die App GAR NICHT: kein Konto wird
 * angelegt, keine Sprachwahl kommt, kein Sperrbildschirm, keine Leitung, kein
 * Abgleich. Auf dem Bildschirm steht allein die Entwurfs-Vorlage mit erfundenen
 * Daten.
 *
 * **Warum vor der App und nicht in ihr:** Der Entwurf soll ohne jede
 * Vorbereitung aufgehen — auch in einem Browser, der Aregoland noch nie gesehen
 * hat. Hinge er in `App.tsx`, stünden die drei Türen davor, die dort jeden
 * erwarten: Sprachwahl (Card 0.31), stilles Anlegen eines neuen Kontos und
 * danach das Zwei-Türen-Onboarding. Wer den Link antippt, will einen Entwurf
 * ansehen und kein Konto bekommen.
 *
 * **Warum kein Menü-Eintrag:** Ein sichtbarer Punkt „Entwurf" wäre für jeden
 * anderen Nutzer ein halb gebauter Bereich in einer fertigen App (**P5**) und
 * Unruhe ohne Zweck (**P13**). Über den Link sieht ihn nur, wer ihn hat; das
 * Stück liegt hinter einem nachgeladenen Import und wird bei niemandem sonst
 * geholt (**P10**).
 *
 * Fällt die Entscheidung, verschwindet diese Datei zusammen mit dem Entwurf und
 * den drei Zeilen in `main.tsx` — es bleibt nichts zurück.
 */
import { createRoot } from "react-dom/client";
import "./styles/index.css";
import { i18nReady } from "./i18n/i18n";
import { applyTheme, loadTheme } from "./app/lib/theme";
import { hideBootSplash } from "./app/lib/boot-splash";
import TimetableDraftScreen from "./app/components/TimetableDraftScreen";

export async function startTimetableDraft(): Promise<void> {
  // Farb-System wie in der App (Hell/Dunkel, Akzent). Ohne den Aufruf blieben
  // die `:root`-Vorgaben aus `theme.css` stehen — der Entwurf sähe dann anders
  // aus als die App drumherum, und genau darüber soll ja geurteilt werden.
  try {
    applyTheme(loadTheme());
  } catch {
    // Kein gespeichertes Theme (frischer Browser) — die CSS-Vorgabe reicht.
  }

  // Die Sprache wird gebraucht, obwohl der Entwurf seinen Wortlaut selbst
  // mitbringt: `TextField form="time"` holt seine Eingabe-Maske aus dem
  // Wortschatz. Ohne das Warten stünde in den beiden Blättern der Schlüssel
  // statt der Maske. Mit derselben Frist wie der App-Start (`main-app.tsx`) —
  // ein hängendes Netz darf auch hier nicht festhalten.
  await Promise.race([
    i18nReady,
    new Promise((resolve) => setTimeout(resolve, 8000)),
  ]).catch(() => {});

  const root = createRoot(document.getElementById("root")!);
  root.render(
    <TimetableDraftScreen
      // Zumachen heißt: ohne den Parameter neu laden. Danach startet die App
      // ganz normal — mit allem, was dieser Weg gerade übersprungen hat.
      onClose={() => {
        try {
          window.location.replace(window.location.pathname);
        } catch {
          /* egal — dann bleibt der Entwurf eben stehen */
        }
      }}
    />,
  );

  // Wie beim App-Start: den statischen Boot-Splash aus `index.html` erst nach
  // dem ersten echten Bild lösen, sonst blitzt Weiß dazwischen.
  requestAnimationFrame(() => requestAnimationFrame(() => hideBootSplash()));
}
