import { useLayoutEffect, useRef, type ReactNode } from "react";
import { writeBannerRowBottom } from "@/app/lib/banner-row-inset";

/**
 * Die Banner-Zeile der Schale: EIN Platz für alles, was app-weit über dem
 * Bildschirm-Bereich steht (Deckblatt 1966, Befund 1966an, Card 0.35).
 *
 * WAS DARIN STEHT. Der Hinweis bei zugem Hör-Riegel, die zwei Update-Banner,
 * „dieses Gerät steht nicht in der Liste", der fehlende Eigentums-Nachweis, die
 * fehlende Konto-Beglaubigung. Jedes davon steht dort, wo der Mensch ist, auf
 * jedem Bildschirm — und der Bildschirm darunter wird kürzer, statt verdeckt zu
 * werden (1966r).
 *
 * WARUM SIE EINE GRENZE BRAUCHT. Genau dieses „der Bereich darunter wird
 * kürzer" wurde bei starkem Zoom zum Ausschluss: bei 400 % (320 × 256 CSS-px)
 * war der Riegel-Hinweis allein 423 px hoch, der Bildschirm-Bereich also 0 px —
 * auf JEDEM Bildschirm. Nichts war mehr erreichbar, und der Hinweis selbst war
 * unten abgeschnitten und nicht zu rollen: weder der Grund noch der Ausweg
 * (R5/WCAG 1.4.10 „Reflow", und P14 dazu — der Grund muss lesbar sein).
 *
 * DIE FORM, und sie gilt für JEDES Banner, auch für eins, das es noch nicht
 * gibt: Die Zeile nimmt höchstens den Anteil des Fensters, der unten in ihrer
 * Klasse steht (`max-h-[…]` — dort und nur dort). Was darin
 * nicht ganz hineinpasst, ROLLT darin — nichts wird abgeschnitten, kein Text
 * geht verloren, und der Bildschirm-Bereich behält den Rest. Der Deckel hängt
 * am Fenster und nicht an einer Pixel-Zahl: er wächst mit einem großen Schirm
 * mit und greift auf einem kleinen genau dann, wenn er muss.
 *
 * SIE SCHREIBT IHRE UNTERKANTE an `<html>` (`--banner-row-bottom`): dort beginnt
 * jede Fläche, die fest am Fenster hängt (`inset-visible`, die Dialoge, der
 * Anruf-Streifen, die Meldungen) — sonst läge sie über dem Banner. Leer ist die
 * Zeile 0 hoch und der Wert 0; dann sitzt alles, wo es immer saß.
 *
 * Gemessen in `tests/banner-row-reflow.spec.ts` (auch mit einem eingesetzten
 * Riesen-Banner, damit die Zusage nicht an den heutigen Texten hängt) und in
 * `tests/listen-notice-views.spec.ts`.
 */

export default function BannerRow({ children }: { children: ReactNode }) {
  const rowRef = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    const row = rowRef.current;
    if (!row) return;
    const write = () => {
      const r = row.getBoundingClientRect();
      writeBannerRowBottom(r.height > 0 ? r.bottom : 0);
    };
    write();
    const observer = new ResizeObserver(write);
    observer.observe(row);
    window.addEventListener("resize", write);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", write);
      writeBannerRowBottom(0);
    };
  }, []);

  return (
    <div
      ref={rowRef}
      data-banner-row=""
      // `shrink-0` + `max-h-[40%]`: die Zeile nimmt, was sie braucht, aber nie
      // mehr als ihren Anteil; `overflow-y-auto` gibt dem Rest darin eine
      // Rollfläche statt einer Schere. `overscroll-contain` hält das Rollen in
      // der Zeile, statt es an den Bildschirm darunter weiterzugeben.
      className="shrink-0 max-h-[40%] overflow-y-auto overscroll-contain"
    >
      {children}
    </div>
  );
}
