/**
 * Prüffall für die Karte am gescheiterten Gründer-Anker (6.112, Deckblatt 1525).
 *
 * Liegt bewusst unter tests/ (nicht src/), wird aber vom Vite-Dev-Server
 * ausgeliefert und transformiert — so lösen sich die nackten Import-Namen
 * (react, @/…) wie im echten App-Code auf. Vorbild:
 * `storage-failure-notice.mount.ts`.
 *
 * **Warum es diesen Lauf braucht** (Befund des Testers, 1525r): Der Anker ist
 * der eine Aufruf, mit dem der Server festhält, wem ein Haus gehört. Scheitert
 * er, sagt die App es — das ist die Zusage aus **P14** und **P16**. Gemessen war
 * bis hierher nur die MODUL-Ebene (`tests/haus-anker-gescheitert.smoke.mjs`:
 * Grund-Einordnung, Speicher, Melden). Die Karte selbst wurde in KEINEM Lauf je
 * gerendert. Fällt sie aus, bleibt der Modul-Lauf grün, das Gate bleibt grün —
 * und der Gründer erfährt wieder nichts. Genau die Form aus 1545: „Der Server
 * konnte alles, der Mensch kam nicht hin" (**P5**).
 *
 * Gemessen wird darum am ECHTEN gerenderten Baustein, nicht an seinem
 * Quelltext.
 *
 * **WAS DIESER LAUF NICHT ERREICHT — ausdrücklich:** die Gründer-Schranke.
 * Sie steht nicht in dieser Karte, sondern eine Ebene darüber im `SpacesScreen`
 * (`!spaceDead && selectedSpace.founderId === identity?.deviceId`). Sie hier zu
 * behaupten hiesse, etwas zu messen, was gar nicht im Bild ist. Wer sie
 * absichern will, braucht den `SpacesScreen` selbst — das ist ein eigener
 * Schnitt und nicht dieser Lauf.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';

import SpaceAnchorFailureNotice from '@/app/components/SpaceAnchorFailureNotice';
import {
  noteSpaceAnchorFailure,
  clearSpaceAnchorFailure,
  type SpaceAnchorFailureReason,
} from '@/app/lib/space-anchor-failure';
import de from '@/i18n/locales/de.json';

/**
 * Welcher Grund welchen Text bekommt — die Zuordnung, um die es geht.
 *
 * **Warum gegen `de.json` und nicht gegen hier hingeschriebene Sätze:** Die
 * Zusage aus **P14** ist nicht „es steht Text da", sondern „es steht DER Grund
 * da, der zu diesem Fall gehört". Ein Lauf, der nur auf Deutsch und Länge
 * prüft, bleibt grün, wenn alle fünf Gründe denselben Satz zeigen — genau das
 * hat der Tester gemessen (1525ad: alle fünf auf den `fremd`-Text gelegt →
 * 11 von 11 grün). Diese Tabelle nagelt die ZUORDNUNG fest, nicht den Wortlaut:
 * wer die Texte umformuliert, bleibt grün; wer den `switch` in der Karte
 * umhängt, wird rot.
 */
const T = (de as { spaces: Record<string, string> }).spaces;
export const ERWARTET: Record<SpaceAnchorFailureReason, { titel: string; body: string }> = {
  fremd:            { titel: T.anchorForeignTitle, body: T.anchorForeignBody },
  zu_jung:          { titel: T.anchorPendingTitle, body: T.anchorTooYoungBody },
  uhr_falsch:       { titel: T.anchorPendingTitle, body: T.anchorClockBody },
  abgelehnt:        { titel: T.anchorPendingTitle, body: T.anchorRejectedBody },
  nicht_erreichbar: { titel: T.anchorPendingTitle, body: T.anchorOfflineBody },
};

export const HOST_ID = 'anchor-notice-host';
export const SPACE_ID = 'space-pruef-1525';

export interface Befund {
  /** Steht die Karte überhaupt da, mit Fläche? */
  sichtbar: boolean;
  /** Der gelesene Text — Titel und Grund zusammen. */
  text: string;
  /** Sieht der Text nach einem rohen Sprach-Schlüssel aus (`spaces.anchor…`)? */
  roherSchluessel: boolean;
  /** Gibt es den „Noch einmal"-Knopf? */
  knopfDa: boolean;
  /** Ist er groß genug zum Tippen (R5, 44×44)? */
  knopfGross: boolean;
  /** Wird die Karte höflich angekündigt (role=status, nicht alert)? */
  hoeflichAngekuendigt: boolean;
  /** Trägt sie irgendwo `role="alert"` (dann drängt sie — falsch, P13)? */
  draengt: boolean;
  /** Ist das Icon vor der Sprachausgabe versteckt (R5)? */
  iconVersteckt: boolean;
  /** Steht der Titel, der zu DIESEM Grund gehört? */
  titelPasst: boolean;
  /** Steht der Grund-Text, der zu DIESEM Grund gehört? */
  bodyPasst: boolean;
}

let root: Root | null = null;

function host(): HTMLElement {
  let el = document.getElementById(HOST_ID);
  if (!el) {
    el = document.createElement('div');
    el.id = HOST_ID;
    // Eigenes Scroll-Fenster: die App nagelt das Dokument fest (app-lock.css).
    el.style.cssText = 'position:fixed;inset:0;overflow:auto;background:var(--bg,#fff);z-index:99999';
    document.body.appendChild(el);
  }
  return el;
}

/**
 * Warten, bis das Bild WIRKLICH steht — nicht 80 ms raten.
 *
 * Wörtlich der Grund aus `storage-failure-notice.mount.ts`: eine feste
 * Wartezeit ist eine Wette auf die Maschine, und gemessen wurde dort einmal ein
 * Knopf unter 44 px, obwohl er da war — die Schrift war noch nicht geladen.
 * Erst auf die Schriften warten, dann messen, bis zwei Messungen dasselbe
 * ergeben. Das setzt das Ergebnis NICHT voraus.
 *
 * `erwarteKarte` unterscheidet die beiden Enden: wo eine Karte erwartet wird,
 * zählt „noch nichts da" nicht als Ruhe; wo keine erwartet wird, ist genau das
 * der Endzustand.
 */
async function warteBisGelegt(erwarteKarte: boolean): Promise<void> {
  try { await (document as Document & { fonts?: { ready: Promise<unknown> } }).fonts?.ready; } catch { /* kennt der Browser nicht */ }
  let vorher = '';
  const ende = Date.now() + 3000;
  while (Date.now() < ende) {
    await new Promise((r) => requestAnimationFrame(() => r(null)));
    const karte = host().querySelector('[role="status"]');
    const kasten = karte?.getBoundingClientRect();
    const jetzt = kasten && kasten.height > 0 ? `${Math.round(kasten.width)}x${Math.round(kasten.height)}` : 'kein';
    if (jetzt === vorher && (!erwarteKarte || jetzt !== 'kein')) return;
    vorher = jetzt;
    await new Promise((r) => setTimeout(r, 25));
  }
}

/**
 * Rendert die Karte einmal.
 *
 * `grund === null` ist die Gegenrichtung: KEIN Fehlschlag abgelegt, dann darf
 * hier auch nichts stehen. Ohne sie wäre „zeig die Karte immer" grün, und ein
 * Hinweis, der immer steht, sagt nichts mehr.
 *
 * Der Fehlschlag wird über den ECHTEN Weg abgelegt (`noteSpaceAnchorFailure`),
 * nicht über einen von Hand gesetzten Merker — so misst der Lauf denselben
 * Pfad, den die App geht.
 */
export async function messen(grund: SpaceAnchorFailureReason | null): Promise<Befund> {
  await abraeumen();

  if (grund) noteSpaceAnchorFailure(SPACE_ID, 'Prüfhaus', grund, 403);

  root = createRoot(host());
  root.render(
    React.createElement(SpaceAnchorFailureNotice, {
      spaceId: SPACE_ID,
      onRetry: () => {},
    }),
  );
  await warteBisGelegt(grund !== null);

  // Der leere Melde-Bereich bleibt mit Absicht stehen (`sr-only`), damit eine
  // Sprachausgabe die Karte später überhaupt ankündigen kann. „Sichtbar" heisst
  // hier darum: eine Karte mit echter Höhe, nicht bloss ein Knoten im Baum.
  const bereich = host().querySelector('[role="status"]') as HTMLElement | null;
  const karte = bereich?.firstElementChild as HTMLElement | null;
  const kasten = karte?.getBoundingClientRect();
  const knopf = host().querySelector('button');
  const knopfKasten = knopf?.getBoundingClientRect();
  const text = (host().textContent ?? '').trim();

  return {
    sichtbar: !!kasten && kasten.width > 0 && kasten.height > 0,
    text,
    roherSchluessel: /spaces\.anchor/.test(text),
    knopfDa: !!knopf,
    knopfGross: !!knopfKasten && knopfKasten.width >= 44 && knopfKasten.height >= 44,
    hoeflichAngekuendigt: !!bereich && bereich.getAttribute('aria-live') === 'polite',
    draengt: !!host().querySelector('[role="alert"]'),
    iconVersteckt: [...host().querySelectorAll('svg')].every(
      (svg) => svg.closest('[aria-hidden="true"]') !== null || svg.getAttribute('aria-hidden') === 'true',
    ),
    titelPasst: grund !== null && text.includes(ERWARTET[grund].titel),
    bodyPasst: grund !== null && text.includes(ERWARTET[grund].body),
  };
}

/**
 * Alle fünf Gründe nacheinander rendern und ihre Texte zurückgeben.
 *
 * Dient der zweiten Richtung: die fünf Texte müssen paarweise VERSCHIEDEN sein.
 * Die Erwartungs-Tabelle oben allein fängt „alle gleich" schon — diese Prüfung
 * fängt zusätzlich den Fall, dass jemand Tabelle UND `switch` gemeinsam
 * verflacht. Sie hängt an keinem Wortlaut.
 */
export async function alleTexte(): Promise<Record<string, string>> {
  const raus: Record<string, string> = {};
  for (const grund of Object.keys(ERWARTET) as SpaceAnchorFailureReason[]) {
    await messen(grund);
    // NUR die Botschaft, ohne die Knopf-Beschriftung. Gemessen: nimmt man den
    // ganzen Text, sehen zwei Gründe mit DERSELBEN Botschaft verschieden aus,
    // sobald einer einen Knopf hat und der andere nicht („Noch einmal" hängt
    // sonst mit drin) — dann prüft diese Zeile den Knopf statt den Grund.
    const bereich = host().querySelector('[role="status"]');
    const knopfText = bereich?.querySelector('button')?.textContent ?? '';
    raus[grund] = (bereich?.textContent ?? '').replace(knopfText, '').trim();
  }
  await abraeumen();
  return raus;
}

export async function abraeumen(): Promise<void> {
  if (root) { root.unmount(); root = null; }
  document.getElementById(HOST_ID)?.remove();
  clearSpaceAnchorFailure(SPACE_ID);
  await new Promise((r) => setTimeout(r, 20));
}
