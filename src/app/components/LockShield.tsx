import { useEffect, useRef, type ReactNode } from "react";
import { OVERLAY_HOST_ATTR, ShieldedContext } from "@/app/components/ui/overlay";

/**
 * Stillstellung hinter einer Vollbild-Sperre (Aufgabe 1605, Card 0.60 in
 * `0 App Module.md`).
 *
 * Ein Sperr-Schirm deckt die App optisch vollständig zu — und nur optisch. Der
 * Tester hat an der echten App gemessen (Befund 1562ae): hinter der PIN-Sperre
 * stand die ganze Navigation im Vorlese-Baum, die Wetter-Kachel mit
 * „Standort wählen" ebenso, und ein erzwungenes Ereignis auf einen Knopf
 * darunter erreichte seinen Handler und feuerte eine Fingerabdruck-Abfrage.
 * Das ist **S16**: „Ohne Entsperren sieht niemand etwas — auch nicht, wer das
 * Gerät in der Hand hält." Gerissen in beiden Richtungen, Lesen wie Bedienen.
 *
 * Dieser Baustein legt alles still, was er umschließt, solange `locked` gilt.
 * Er zeichnet nichts (`display: contents`) und ändert kein Layout.
 *
 * ── Warum DREI Riegel und nicht einer ───────────────────────────────────────
 * Gemessen am 06.09.2026 in Chromium (`/tmp`-Messung, Gegenproben mit und ohne
 * jeden Riegel), weil keiner der drei allein trägt:
 *
 *   `inert`        nimmt den Zweig aus dem ECHTEN Zugänglichkeits-Baum von
 *                  Chromium (CDP `Accessibility.getFullAXTree`: der Knopf ist
 *                  danach `ignored`), sperrt Fokus und Zeiger. Das ist der
 *                  Riegel, der gegen eine Vorlese-Hilfe wirkt — sie findet
 *                  nichts mehr, was sie ansagen oder auslösen könnte.
 *   `aria-hidden`  ist der Riegel, den ein PRÜFWERKZEUG sieht. Playwrights
 *                  `ariaSnapshot` kennt `inert` nicht (0 Fundstellen in seinem
 *                  eingespritzten Skript) — mit `inert` allein bliebe der
 *                  Zweig dort stehen, und die Zusicherung wäre nicht messbar.
 *   Ereignis-Fang  weil WEDER `inert` NOCH `aria-hidden` NOCH `display:none`
 *                  einen von Hand ausgelösten Klick aufhalten: gemessen fuhr
 *                  `el.click()` und `dispatchEvent(new MouseEvent('click'))`
 *                  in ALLEN drei Lagen bis in den Handler. Genau diese Hälfte
 *                  war der schwerere Teil des Befunds, und sie ist mit keinem
 *                  Attribut zu schließen.
 *
 * ── Wie weit „keiner trägt allein" reicht — und wo nicht ────────────────────
 * Der Prüfer hat dieselben Mutanten gegen den ECHTEN Baum gefahren (1605j), und
 * dort fällt die Aussage anders aus als am Prüfwerkzeug:
 *
 *                        echter AX-Baum   ariaSnapshot   Fokus haftet   Ereignis
 *   heiler Baum          KEINE            nein           nein           blockiert
 *   ohne `aria-hidden`   KEINE            JA             nein           blockiert
 *   ohne `inert`         KEINE            nein           JA             blockiert
 *   ohne Ereignis-Fang   KEINE            nein           nein           ERREICHT
 *
 * Im ECHTEN Baum trägt also JEDES der beiden Attribute allein. Gegen eine
 * Vorlese-Hilfe ist das ein doppelter Boden, nicht ein einfacher. Für den FOKUS
 * und für das AUSLÖSEN gilt „keiner allein" unverändert — und für die
 * MESSBARKEIT: mit `inert` allein könnte kein Lauf die Zusage nachweisen.
 *
 * WER EINS DER ATTRIBUTE EINSPAREN WILL, liest die Tabelle zeilenweise: für den
 * Schutz ginge es, für die Prüfbarkeit nicht. Und die beiden sind weniger
 * unabhängig, als die Tabelle aussehen lässt — Chromium hebt `aria-hidden`
 * wieder auf, sobald ein Nachfahre den Fokus behält („Blocked aria-hidden on an
 * element because its descendant retained focus"). Ohne `inert` wäre der Zweig
 * fokussierbar, und dann könnte diese Notbremse `aria-hidden` mit aushebeln.
 * Gemessen ist je EIN Mutant, nicht beide zugleich — die Zeile „ohne `inert`"
 * oben hatte den Fokus nirgends drin.
 *
 * ── Wie der Fang gebaut ist, und warum genau so ─────────────────────────────
 * Ein Lauscher am `document` in der EINFANG-Phase. Er sitzt damit über der
 * Ereignis-Verteilung von React (die hängt an der Wurzel, also weiter innen):
 * wird die Weitergabe hier angehalten, läuft kein einziger `onClick` mehr, und
 * auch kein Lauscher, den ein Element unter der Sperre selbst angemeldet hat.
 *
 * Angehalten wird NUR, was aus dem stillgelegten Zweig kommt (`contains`), nie
 * das Gegenteil („alles außer der Sperre"). Die Richtung ist mit Absicht so
 * gewählt: **wer zu weit sperrt, sperrt die Entsperrung mit aus** — dann kommt
 * niemand mehr in sein Konto, auch der Berechtigte nicht. Der Sperr-Schirm ist
 * ein Geschwister dieses Bausteins, kein Kind; er kann von diesem Fang darum
 * nicht einmal versehentlich getroffen werden.
 *
 * ── Die eine Stelle, die `contains` NICHT erwischt ──────────────────────────
 * Eine Überlagerung (Menü, Dialog, Ziehen-Ebene) hängt ihre Ebene an den
 * Dokument-Rumpf und liegt damit im DOM neben diesem Baustein statt darin — im
 * Baum ist sie trotzdem sein Kind. Der Fall ist echt: die App legt sich von
 * selbst schlafen (`useAutoLock`), ein offener Dialog bliebe sonst vor der
 * Sperre stehen. Weitergereicht wird die Zugehörigkeit über {@link
 * ShieldedContext}: `useOverlayHost` setzt dieselben zwei Attribute auf seine
 * Ebene, und dieser Fang erkennt sie an genau dieser Spur wieder. Eine Ebene,
 * die der SPERR-SCHIRM selbst aufmacht, steht außerhalb des Anbieters, bekommt
 * die Spur nicht und bleibt bedienbar.
 *
 * Umgekehrt darf die stillgelegte Ebene die SPERRE nicht mitsperren: ihre
 * Riegel am Rumpf (`body` ohne Druck, `aria-hidden` auf `#root`) träfen den
 * Sperr-Schirm, der in `#root` liegt. Solange {@link ShieldedContext} wahr ist,
 * lässt sie sie darum los (`useAriaHideOutside`, `useBlockOutsidePointerEvents`
 * in `ui/overlay.tsx`, Aufgabe 1732) — still bleibt die App trotzdem, weil
 * dieser Baustein und das `inert` der Ebene dafür reichen.
 */

/**
 * Die Ereignis-Arten, über die eine Bedienung ausgelöst werden kann. Bewusst
 * eine Liste und kein „alles": ein Fang über jede Art hinweg hielte auch das an,
 * was gar keine Bedienung ist (Laden, Größenänderung, eigene Nachrichten der
 * App) — und ein Riegel, der zu viel greift, wird irgendwann herausgenommen.
 */
const BEDIEN_EREIGNISSE = [
  "click",
  "auxclick",
  "dblclick",
  "contextmenu",
  "mousedown",
  "mouseup",
  "pointerdown",
  "pointerup",
  "touchstart",
  "touchend",
  "keydown",
  "keypress",
  "keyup",
  "input",
  "change",
  "submit",
  "dragstart",
  "drop",
] as const;

/**
 * React 18 kennt `inert` noch nicht als Eigenschaft. Als Zeichenkette reicht es
 * sie unverändert ans Element durch — und `inert=""` ist die gültige Schreibung
 * des leeren Wahrheitswert-Attributs.
 *
 * NICHT `inert={false}` schreiben, wenn es einmal eine Eigenschaft wird: das
 * Attribut ist wahr, sobald es DASTEHT, `inert="false"` sperrt also genauso zu.
 * Darum steht hier ein Objekt, das entweder ganz oder gar nicht gestreut wird.
 */
const INERT_ATTRIBUT = { inert: "" } as unknown as { inert?: string };

interface Props {
  /** Deckt gerade eine Vollbild-Sperre den Schirm? */
  locked: boolean;
  children: ReactNode;
}

export default function LockShield({ locked, children }: Props) {
  const wurzelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!locked) return;
    // Eine stillgelegte Portal-Ebene trägt `inert` UND die Ebenen-Marke — beides
    // setzt nur `useOverlayHost`, und nur wenn sie aus dem abgeschirmten Baum
    // stammt. Danach wird hier gefragt, statt jede Ebene am Rumpf zu greifen.
    const ABGESCHIRMTE_EBENE = `[${OVERLAY_HOST_ATTR}][inert]`;
    const fangen = (event: Event) => {
      const wurzel = wurzelRef.current;
      const ziel = event.target;
      if (!wurzel || !(ziel instanceof Node)) return;
      const drin =
        wurzel.contains(ziel) ||
        (ziel instanceof Element
          ? !!ziel.closest(ABGESCHIRMTE_EBENE)
          : !!ziel.parentElement?.closest(ABGESCHIRMTE_EBENE));
      if (!drin) return;
      if (event.cancelable) event.preventDefault();
      event.stopPropagation();
    };
    // `passive: false`, weil Zeiger- und Tastberührungen sonst als „liest nur
    // mit" angemeldet werden und `preventDefault()` dort wirkungslos bliebe.
    const optionen = { capture: true, passive: false } as const;
    for (const art of BEDIEN_EREIGNISSE) document.addEventListener(art, fangen, optionen);
    return () => {
      for (const art of BEDIEN_EREIGNISSE) document.removeEventListener(art, fangen, true);
    };
  }, [locked]);

  return (
    <ShieldedContext.Provider value={locked}>
    <div
      ref={wurzelRef}
      // Zeichnet nichts und verschiebt nichts: der Baustein liegt zwischen
      // bestehenden Kästen, deren Layout unverändert bleiben muss.
      style={{ display: "contents" }}
      aria-hidden={locked || undefined}
      {...(locked ? INERT_ATTRIBUT : null)}
    >
      {children}
    </div>
    </ShieldedContext.Provider>
  );
}
