/**
 * UI-Standard-Pruefer — zwei Modi: PORTAL und ANSICHT (Doku 0.1.8).
 *
 * WARUM ES DIESEN PRUEFER GIBT: Die bisherigen DOM-Messungen haengten ihren
 * Suchlauf an den Einhaeng-Punkt der App (`#root`, `#chat-host`, …). Dialoge,
 * Blaetter und Menues haengen aber NICHT dort — der Ueberlagerungs-Baustein
 * haengt sie per Portal direkt an `document.body`. Die Messung lief also ueber
 * einen Baum, in dem der
 * geoeffnete Dialog gar nicht vorkam, fand nichts und meldete „sauber". Ein
 * gruener Haken ohne Pruefung: die Modul-Durchgaenge 911 bis 918 haben ihre
 * Dialoge auf diese Weise nie gemessen.
 *
 * Der PORTAL-Modus sucht darum ausdruecklich die Portal-Ebenen — jedes
 * `[role=dialog|alertdialog|menu]` bzw. jede Portal-Ebene an ihrer Marke
 * `data-app-overlay` AUSSERHALB von `#root`.
 *
 * WARUM ES DEN ZWEITEN MODUS GIBT: Genau diese Schaerfe war die naechste Luecke.
 * Eine gewoehnliche ANSICHT — eine Liste, ein Schirm — hat gar keine
 * Portal-Ebene. Ein Fall dafuer fiel mit „Ebenen 0, Bedienelemente 0" als
 * „ging nicht auf" durch, und damit war jede Liste und jeder Schirm der App fuer
 * Antipp-Ziele, Namen und Kontrast UNGEMESSEN: geprueft wurde nur, was in einem
 * Portal sitzt. Von Hand nachgestellt fiel sofort ein echter Verstoss heraus
 * (ein Oeffnen-Knopf mass 40 x 44 statt 44 x 44).
 *
 * Der ANSICHTS-Modus misst darum denselben Satz Zusicherungen ueber den
 * Einhaeng-Punkt des Falls (`#ui-standard-audit-host`) statt ueber die
 * Portal-Ebenen. Sonst ist alles gleich — dieselben Ausnahmen, dieselben
 * Messwerte, dieselbe Ausgabe. Vier Zusicherungen aus dem EAA-Check:
 *
 *   1. Kontrast (WCAG-AA)      — Text gegen die echte Flaeche dahinter,
 *                                4,5:1 normal / 3:1 gross
 *   2. Tap-Ziel (>= 44 x 44)   — jeder Knopf, jedes Feld, jeder Menue-Eintrag
 *   3. Screenreader-Name       — jedes Bedienelement hat einen Namen
 *   4. Waagerechter Ueberlauf  — nichts ragt aus dem Fenster, nichts wird
 *                                unerreichbar abgeschnitten
 *
 * Laeuft im Browser (der Dev-Server transformiert die Datei wie App-Code) und
 * gibt reine Daten zurueck — das Urteil faellt der Spec.
 */

/** Was gilt als Bedienelement? */
const INTERACTIVE =
  'button, a[href], input, textarea, select, [role="button"], [role="menuitem"], ' +
  '[role="menuitemcheckbox"], [role="menuitemradio"], [role="option"], [role="tab"], ' +
  '[role="switch"], [role="checkbox"], [role="radio"], [role="slider"], [tabindex]:not([tabindex="-1"])';

/** Wo haengen die Portal-Ebenen? Alles davon liegt ausserhalb von `#root`. */
const PORTAL_LAYER =
  '[role="dialog"], [role="alertdialog"], [role="menu"], [data-app-overlay]';

/** Grenzwert Tap-Ziel in px; die halbe Pixel Toleranz faengt Rundung ab. */
const MIN_TAP = 43.5;

/**
 * Einhaeng-Punkt der gemessenen Faelle — die Wurzel des ANSICHTS-Modus.
 *
 * Steht hier und nicht in `ui-standard-audit.base.ts`, obwohl der Punkt DORT
 * angelegt wird: diese Datei hat keine einzige Abhaengigkeit (kein React, kein
 * i18n), die andere zieht den halben App-Baum nach. Base holt die Kennung von
 * hier, nicht umgekehrt — so gibt es EINE Quelle und trotzdem keinen Ring.
 */
export const AUDIT_HOST_ID = 'ui-standard-audit-host';

/**
 * Was gemessen wird: die Portal-Ebenen (Dialog, Blatt, Menue) oder die Ansicht
 * selbst (Schirm, Liste).
 */
export type AuditModus = 'portal' | 'ansicht';

export interface Finding {
  /** Welche der vier Zusicherungen ist gerissen? */
  kind: 'contrast' | 'tap' | 'name' | 'overflow';
  /** Kurzbeschreibung des Elements (Name oder Text-Anfang). */
  label: string;
  /** Auswahl-Pfad zum Wiederfinden. */
  path: string;
  /** Messwert im Klartext ("3.1:1 bei 14px", "38x44", "+27px"). */
  detail: string;
}

export interface AuditResult {
  /**
   * Wieviele Wurzeln wurden gemessen? Im Portal-Modus die Zahl der offenen
   * Ebenen (0 = der Dialog ging gar nicht auf), im Ansichts-Modus 1 fuer den
   * gefuellten Einhaeng-Punkt (0 = der Schirm hat nichts gerendert).
   */
  layers: number;
  /** Wieviele Bedienelemente wurden gemessen? 0 = leere Wurzel, Messung wertlos. */
  interactives: number;
  /**
   * Welches Erscheinungsbild lag beim Messen wirklich an — `dark` oder `light`?
   * Die App wendet ihr gespeichertes Theme beim Hochfahren selbst an; kommt das
   * NACH dem Umschalten des Tests, misst der „Hell"-Durchgang in Wahrheit
   * Dunkel und meldet Kontrast-Werte der falschen Seite. Die Spec klagt den
   * Wert darum ein, statt ihm zu vertrauen.
   */
  theme: 'dark' | 'light' | 'unbestimmt';
  findings: Finding[];
}

/**
 * Farb-String → sRGB. Das Theme rechnet in `oklch()`; ein Regex auf Zahlen
 * wuerde dessen L/C/H als R/G/B missdeuten. Darum die Umrechnung dem Browser
 * selbst ueberlassen: auf ein 1x1-Canvas malen und das Pixel zuruecklesen.
 * (Gleiches Verfahren wie `chat-theme-roles.contrast.ts`.)
 */
function makeToRgb(): (color: string) => [number, number, number, number] {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 1;
  const ctx = cv.getContext('2d', { willReadFrequently: true })!;
  return (color: string) => {
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = '#000';
    ctx.fillStyle = color; // ungueltig → bleibt #000, faellt als Ausreisser auf
    ctx.globalCompositeOperation = 'copy';
    ctx.fillRect(0, 0, 1, 1);
    const d = ctx.getImageData(0, 0, 1, 1).data;
    return [d[0], d[1], d[2], d[3] / 255];
  };
}

function relLum(rgb: number[]): number {
  const f = (v: number): number => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(rgb[0]) + 0.7152 * f(rgb[1]) + 0.0722 * f(rgb[2]);
}

/** Vordergrund mit Alpha ueber einen Hintergrund legen. */
function over(fg: [number, number, number, number], bg: number[]): number[] {
  return [0, 1, 2].map((i) => fg[i] * fg[3] + bg[i] * (1 - fg[3]));
}

/** Kurzer, wiedererkennbarer Name eines Elements. */
function labelOf(el: Element): string {
  const aria = el.getAttribute('aria-label')?.trim();
  if (aria) return aria;
  const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
  if (text) return text.slice(0, 40);
  const title = el.getAttribute('title')?.trim();
  if (title) return title.slice(0, 40);
  return `<${el.tagName.toLowerCase()}>`;
}

/** Auswahl-Pfad, mit dem sich das Element im DOM wiederfinden laesst. */
function pathOf(el: Element): string {
  const parts: string[] = [];
  let cur: Element | null = el;
  for (let depth = 0; cur && depth < 4; depth++) {
    const cls = String((cur as HTMLElement).className ?? '')
      .split(/\s+/)
      .filter((c) => c && !c.startsWith('data-'))
      .slice(0, 2)
      .join('.');
    parts.unshift(cur.tagName.toLowerCase() + (cls ? '.' + cls : ''));
    cur = cur.parentElement;
  }
  return parts.join(' > ');
}

/** Unsichtbar? Dann ist jede Messung daran bedeutungslos. */
function isHidden(el: Element): boolean {
  const cs = getComputedStyle(el);
  if (cs.display === 'none' || cs.visibility === 'hidden') return true;
  if (parseFloat(cs.opacity || '1') === 0) return true;
  if (el.getAttribute('aria-hidden') === 'true') return true;
  const box = el.getBoundingClientRect();
  return box.width < 1 || box.height < 1;
}

/**
 * Gesperrte Bedienelemente sind vom Kontrast-Mindestwert ausgenommen (WCAG 1.4.3
 * „inactive user interface components"). Ohne diese Ausnahme meldet jeder
 * ausgegraute Knopf einen Fehler, den es nicht gibt.
 */
function isDisabled(el: Element): boolean {
  for (let n: Element | null = el; n; n = n.parentElement) {
    if ((n as HTMLButtonElement).disabled) return true;
    if (n.getAttribute('aria-disabled') === 'true') return true;
    if (n.getAttribute('data-disabled') !== null) return true;
    // Die Beschriftung eines gesperrten Feldes gehoert zum gesperrten Element
    // und faellt unter dieselbe Ausnahme. Ohne diesen Zweig meldet jede
    // ausgegraute Formular-Gruppe ihre Beschriftungen als Kontrast-Fehler —
    // gegraut wird ueber die Deckkraft des Umschlags, das Label selbst traegt
    // kein `disabled`.
    const forId = n.getAttribute('for');
    if (forId) {
      const target = document.getElementById(forId);
      if (target && ((target as HTMLInputElement).disabled || target.getAttribute('aria-disabled') === 'true')) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Reine Deko — steckt in einem Teilbaum, den ein `aria-hidden="true"` weiter
 * OBEN schon von der Sprachausgabe ausgenommen hat.
 *
 * `isHidden` sieht nur das Element selbst. Ein Icon-Slot ist aber typischerweise
 * `<span aria-hidden="true"><span class="text-base">🎄</span></span>`: der
 * aeussere Span traegt die Markierung, gemessen wird der innere — und der faellt
 * durch, obwohl er fuer die Sprachausgabe gar nicht existiert.
 *
 * Fuer den KONTRAST ist das ein Scheinbefund, und zwar doppelt: der Mindestwert
 * aus WCAG 1.4.3 gilt fuer TEXT, nicht fuer Zierrat, und bei einem Emoji misst
 * er ohnehin die falsche Sache — ein Emoji wird als eigener Farb-Glyph
 * gezeichnet, die `color`-Eigenschaft faerbt es gar nicht. Gemeldet wurde also
 * der Kontrast einer Farbe, die man auf dem Schirm nirgends sieht.
 *
 * BEWUSST nur im Kontrast-Durchgang. Bei Tap-Ziel und Namen bleibt so ein
 * Element scharf gestellt: ein BEDIENELEMENT unter `aria-hidden` ist kein
 * Scheinbefund, sondern ein echter Fehler (fuer die Sprachausgabe unerreichbar)
 * — den darf diese Ausnahme nicht zudecken.
 */
function isDecorative(el: Element): boolean {
  for (let n: Element | null = el.parentElement; n; n = n.parentElement) {
    if (n.getAttribute('aria-hidden') === 'true') return true;
  }
  return false;
}

/**
 * Ein `<a>` mitten im Fliesstext ist kein eigenstaendiges Tap-Ziel (WCAG 2.5.8,
 * Ausnahme „inline"). Sonst meldet jeder Link in einem Satz 20 px Hoehe.
 */
function isInlineLink(el: Element): boolean {
  if (el.tagName !== 'A') return false;
  return getComputedStyle(el).display.startsWith('inline');
}

/**
 * Nur-fuer-Sprachausgabe (Tailwind `sr-only`): 1x1 px, abgeschnitten, aber mit
 * vollem Text darin. Fuer die Sprachausgabe genau richtig — fuer die
 * Ueberlauf-Messung ein Scheinbefund, denn „228 px Inhalt in 1 px Behaelter"
 * ist hier der ZWECK, nicht der Fehler.
 */
function isScreenReaderOnly(el: Element): boolean {
  const cs = getComputedStyle(el);
  if (cs.position !== 'absolute') return false;
  const box = el.getBoundingClientRect();
  return box.width <= 1.5 && box.height <= 1.5;
}

/**
 * Ein Feld, das nur der Traeger fuer eine gestylte Flaeche ist (`sr-only`,
 * `appearance: none` auf 0 px, verstecktes Datei-Feld), traegt sein Tap-Ziel
 * nicht selbst — das tut das Label darum herum.
 */
function isProxyInput(el: Element): boolean {
  if (el.tagName !== 'INPUT') return false;
  const type = (el as HTMLInputElement).type;
  if (type === 'file' || type === 'hidden') return true;
  const cs = getComputedStyle(el);
  return cs.position === 'absolute' && parseFloat(cs.opacity || '1') < 0.05;
}

/**
 * Echte Flaeche hinter einem Element: den Baum hoch, jede halbdurchsichtige
 * Schicht korrekt ueberlagern, bis eine deckende kommt. Bei einem Dialog endet
 * das an dessen eigener Flaeche — der Ueberlagerungs-Schleier davor spielt fuer
 * den Text IM Dialog keine Rolle.
 */
function backgroundOf(el: Element, toRgb: ReturnType<typeof makeToRgb>): number[] {
  const stack: [number, number, number, number][] = [];
  let cur: Element | null = el;
  while (cur) {
    const c = toRgb(getComputedStyle(cur).backgroundColor);
    if (c[3] > 0) stack.push(c);
    if (c[3] >= 0.999) break;
    cur = cur.parentElement;
  }
  let base = [255, 255, 255];
  for (let i = stack.length - 1; i >= 0; i--) base = over(stack[i], base);
  return base;
}

/**
 * Warten, bis die Einblendung wirklich durch ist.
 *
 * Ohne das misst der Lauf mitten in `animate-in fade-in-0 zoom-in-95` (0.1.8):
 * die Karte steht dann noch auf 95 % — ein Knopf mit `min-h-[44px]` misst 42 px
 * — und die Schrift ist noch halb durchsichtig, was jeden Kontrast-Wert Richtung
 * 1:1 zieht. Beide Scheinbefunde hatten dieselbe Ursache.
 *
 * Verfahren wie in `tests/stable-box.ts`, und aus demselben Grund in dieser
 * Reihenfolge: ZWEI Frames Vorlauf (eine gerade eingehaengte Einblendung laeuft
 * im ersten Frame noch gar nicht — ohne Vorlauf faende die Abfrage unten keine
 * Animation vor und hielte die Anfangsgroesse fuer „fertig"), dann auf das Ende
 * aller Animationen warten, dann drei Frames mit unveraenderter Groesse als
 * Sicherheitsnetz fuer alles, was nicht ueber die Animations-API laeuft.
 */
/**
 * Laeuft diese Animation ueberhaupt jemals aus?
 *
 * Auf eine ENDLOSE zu warten heisst warten bis in alle Ewigkeit: ihr `finished`
 * loest nie auf, und `settle()` kaeme nie zurueck — der Durchgang haengt, bis
 * die Frist ihn abraeumt, ohne einen einzigen Messwert.
 *
 * Im Portal-Modus fiel das nie auf: ein Dialog blendet ein und steht dann. Eine
 * ANSICHT dagegen ist voll davon — der unbestimmte Fortschrittsbalken (0.1.41,
 * `progress-drift … infinite`), jeder Lade-Kreisel, der Puls am eingehenden
 * Anruf. Genau daran blieb der erste Lauf des Baustein-Schaufensters haengen.
 *
 * Uebersprungen wird nur das WARTEN, nicht die Messung: die Drei-Frames-Probe
 * darunter laeuft weiter, und eine endlose Animation aendert ohnehin nur, was
 * sie staendig aendert — ihr „fertig" gibt es nicht abzuwarten.
 */
function endlich(a: Animation): boolean {
  const timing = a.effect?.getComputedTiming();
  if (!timing) return true;
  return Number.isFinite(timing.iterations ?? 1) && Number.isFinite(Number(timing.endTime ?? 0));
}

export async function settle(modus: AuditModus = 'portal'): Promise<void> {
  const nextFrame = (): Promise<void> => new Promise((r) => requestAnimationFrame(() => r()));
  await nextFrame();
  await nextFrame();

  // Ein Schirm, der noch nachlaedt, sagt es mit `aria-busy` (der Lade-Platzhalter
  // eines `lazy()`-Unterschirms). Bis das weg ist, gibt es nichts zu messen —
  // unter Last kam sonst der Platzhalter statt der Seite in die Messung:
  // „Wurzeln 1, Bedienelemente 0" (hilfe/bedienung, hilfe/datenschutz, 2729q).
  // Hoechstens 15 s: was danach noch laedt, misst die Leer-Pruefung als leer.
  const bisFrei = Date.now() + 15_000;
  while (document.querySelector('[aria-busy="true"]') && Date.now() < bisFrei) {
    await new Promise((r) => setTimeout(r, 100));
  }

  const layers = auditRoots(modus);
  const running = layers.flatMap((el) => (el as HTMLElement).getAnimations?.({ subtree: true }) ?? []);
  // Auch der Ueberlagerungs-Schleier blendet ein und haengt als Geschwister
  // daneben — seine Animation zaehlt mit, sonst misst der Lauf gegen eine
  // Flaeche, die noch gar nicht steht.
  const siblings = Array.from(document.body.children).flatMap(
    (el) => (el as HTMLElement).getAnimations?.({ subtree: true }) ?? [],
  );
  await Promise.all(
    [...running, ...siblings].filter(endlich).map((a) => a.finished.catch(() => undefined)),
  );

  await new Promise<void>((resolve) => {
    let lastWidth = -1;
    let lastHeight = -1;
    let stableFrames = 0;
    const tick = (): void => {
      const target = auditRoots(modus)[0] as HTMLElement | undefined;
      const rect = target?.getBoundingClientRect();
      const w = rect?.width ?? -1;
      const h = rect?.height ?? -1;
      if (w === lastWidth && h === lastHeight) {
        stableFrames += 1;
        if (stableFrames >= 3) {
          resolve();
          return;
        }
      } else {
        stableFrames = 0;
        lastWidth = w;
        lastHeight = h;
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

/** Alle Portal-Ebenen, die gerade offen liegen (alles ausserhalb von `#root`). */
export function portalLayers(): Element[] {
  const root = document.getElementById('root');
  return Array.from(document.querySelectorAll(PORTAL_LAYER)).filter(
    (el) => !(root && root.contains(el)) && !isHidden(el),
  );
}

/**
 * Die Ansicht selbst — der Einhaeng-Punkt des Falls, EINE Wurzel.
 *
 * Ein leerer Einhaeng-Punkt zaehlt bewusst NICHT als Wurzel. Sonst meldet ein
 * Schirm, der gar nichts gerendert hat (der klassische Fall: er bricht beim
 * Aufbau ab, weil ihm im Bestand etwas fehlt), brav „1 Ebene, 0 Bedienelemente"
 * — und die Leer-Pruefung der Spec haette zwei verschiedene Ursachen unter
 * einem Wert. So faellt er als „ging gar nicht auf" heraus, genau wie ein
 * Dialog, der nicht aufging.
 *
 * Die echte App im ausgeblendeten `#root` liegt AUSSERHALB dieses Punktes und
 * kann darum nicht mitgemessen werden — dieselbe Trennung, die im Portal-Modus
 * der `#root`-Filter oben leistet.
 */
export function viewRoots(): Element[] {
  const host = document.getElementById(AUDIT_HOST_ID);
  if (!host || host.children.length === 0) return [];
  return [host];
}

/** Die Wurzeln, die in diesem Modus gemessen werden. */
export function auditRoots(modus: AuditModus): Element[] {
  return modus === 'ansicht' ? viewRoots() : portalLayers();
}

/**
 * Misst die uebergebenen Wurzeln — im Portal-Modus die offenen Ebenen, im
 * Ansichts-Modus den Einhaeng-Punkt. Ab hier ist beides dasselbe: gleiche
 * Zusicherungen, gleiche Ausnahmen, gleiche Ausgabe.
 *
 * `viewportWidth` ist die Fensterbreite, gegen die der waagerechte Ueberlauf
 * geprueft wird — bewusst `documentElement.clientWidth`, also ohne Scrollbalken.
 */
export function auditIn(layers: Element[]): AuditResult {
  const toRgb = makeToRgb();
  const viewportWidth = document.documentElement.clientWidth;
  const findings: Finding[] = [];
  // ZWEI Merklisten, nicht eine.
  //
  // Beide Durchgaenge merken sich, was sie schon hatten — sonst meldet eine
  // geschachtelte Ebene (Menue in einem Dialog) dasselbe Element zweimal. Mit
  // EINER gemeinsamen Liste frisst aber der Kontrast-Durchgang dem Tap-/Namens-
  // Durchgang die Elemente weg: ein Knopf, der nur Text traegt und KEIN
  // Kind-Element (`<Button>Abbrechen</Button>`), ist fuer den Kontrast ein
  // Blatt-Knoten, landet in der Liste und wird danach uebersprungen.
  //
  // Folge, und die war teuer: Tap-Ziel und Screenreader-Name wurden an genau
  // diesen Knoepfen NIE gemessen. Betroffen war jeder reine Text-Knopf — also
  // beide Knoepfe jedes `ConfirmDialog` (0.1.8) und damit die haeufigste
  // Dialog-Form der App. Nach aussen sah das nicht nach einem Fehler aus,
  // sondern nach einem leeren Dialog: „Ebenen 1, Bedienelemente 0".
  const seenContrast = new Set<Element>();
  const seenInteractive = new Set<Element>();
  let interactives = 0;

  for (const layer of layers) {
    // --- 1. Kontrast --------------------------------------------------------
    for (const el of Array.from(layer.querySelectorAll('*'))) {
      if (seenContrast.has(el)) continue;
      const text = (el.textContent ?? '').trim();
      // Nur Blatt-Knoten mit eigenem Text: sonst wird derselbe Satz einmal pro
      // Eltern-Ebene gemeldet, mit der Farbe der falschen Ebene.
      if (!text || el.children.length > 0) continue;
      if (isHidden(el) || isDisabled(el) || isDecorative(el)) continue;
      // 4936u: `sr-only` text is never drawn — it has no contrast to measure
      // (the toggle buttons carry their name so, check-android-names / 0.3).
      if (isScreenReaderOnly(el)) continue;
      const cs = getComputedStyle(el);
      const bg = backgroundOf(el, toRgb);
      // Deckkraft der ganzen Kette (opacity-80 usw.) auf die Schrift anrechnen.
      let opacity = 1;
      for (let n: Element | null = el; n; n = n.parentElement) {
        opacity *= Number(getComputedStyle(n).opacity || 1);
      }
      const fg = toRgb(cs.color);
      const eff = over([fg[0], fg[1], fg[2], fg[3] * opacity], bg);
      const [hi, lo] = [relLum(eff), relLum(bg)].sort((a, b) => b - a);
      const ratio = (hi + 0.05) / (lo + 0.05);
      const size = parseFloat(cs.fontSize);
      const bold = Number(cs.fontWeight) >= 700;
      // „Gross" nach WCAG: ab 24 px, fett ab 18,66 px.
      const large = size >= 24 || (bold && size >= 18.66);
      const need = large ? 3 : 4.5;
      if (ratio + 0.005 < need) {
        findings.push({
          kind: 'contrast',
          label: text.slice(0, 40),
          path: pathOf(el),
          detail: `${ratio.toFixed(2)}:1 bei ${Math.round(size)}px${bold ? ' fett' : ''} (noetig ${need}:1)`,
        });
      }
      seenContrast.add(el);
    }

    // --- 2./3. Tap-Ziel + Screenreader-Name ---------------------------------
    for (const el of Array.from(layer.querySelectorAll(INTERACTIVE))) {
      if (seenInteractive.has(el)) continue;
      seenInteractive.add(el);
      if (isProxyInput(el)) continue;

      // Auf nichts zusammengedrueckt. Ein Bedienelement, das zwar gezeichnet
      // wird (kein `display:none`, nicht durchsichtig, nicht nur fuer die
      // Sprachausgabe), aber auf 0 px steht, ist NICHT versteckt — es ist
      // kaputt. Typischer Hergang: ein Flex-Kind ohne `shrink-0` neben einem
      // `flex-1`-Nachbarn. Weil so ein Element durch jede Groessen-Pruefung
      // faellt (die ueberspringt Unsichtbares), blieb es bisher unbemerkt:
      // gefunden wurde die private Schalter-Spur im Termin-Editor nur, weil
      // ihr Knopf lose ueber der Ueberschrift lag.
      const cs = getComputedStyle(el);
      const box = el.getBoundingClientRect();
      const gezeichnet =
        cs.display !== 'none' &&
        cs.visibility !== 'hidden' &&
        parseFloat(cs.opacity || '1') > 0 &&
        el.getAttribute('aria-hidden') !== 'true' &&
        !isScreenReaderOnly(el);
      if (gezeichnet && (box.width < 2 || box.height < 2)) {
        interactives += 1;
        findings.push({
          kind: 'tap',
          label: labelOf(el),
          path: pathOf(el),
          detail: `auf ${Math.round(box.width)}x${Math.round(box.height)} px zusammengedrueckt (fehlendes shrink-0?)`,
        });
        continue;
      }

      if (isHidden(el)) continue;
      interactives += 1;

      if (!isInlineLink(el) && (box.width < MIN_TAP || box.height < MIN_TAP)) {
        findings.push({
          kind: 'tap',
          label: labelOf(el),
          path: pathOf(el),
          detail: `${Math.round(box.width)}x${Math.round(box.height)} px (noetig 44x44)`,
        });
      }

      const named =
        (el.getAttribute('aria-label') ?? '').trim() !== '' ||
        (el.getAttribute('aria-labelledby') ?? '').trim() !== '' ||
        (el.getAttribute('title') ?? '').trim() !== '' ||
        (el.textContent ?? '').trim() !== '' ||
        // Feld mit sichtbarer Beschriftung daneben (`<label for>`).
        (el.id !== '' && document.querySelector(`label[for="${CSS.escape(el.id)}"]`) !== null) ||
        // Bild-Knopf: das `alt` des Bildes ist der Name.
        Array.from(el.querySelectorAll('img[alt]')).some(
          (img) => (img.getAttribute('alt') ?? '').trim() !== '',
        );
      if (!named) {
        findings.push({
          kind: 'name',
          label: pathOf(el),
          path: pathOf(el),
          detail: 'kein aria-label, kein Text, kein aria-labelledby',
        });
      }
    }

    // --- 4. Waagerechter Ueberlauf ------------------------------------------
    // (a) Sichtbares ragt aus dem Fenster.
    const spilled: Element[] = [];
    for (const el of Array.from(layer.querySelectorAll(INTERACTIVE + ', img, p, h1, h2, h3'))) {
      if (isHidden(el) || isScreenReaderOnly(el)) continue;
      const box = el.getBoundingClientRect();
      if (box.width <= 0) continue;
      if (box.right > viewportWidth + 0.5) {
        spilled.push(el);
        findings.push({
          kind: 'overflow',
          label: labelOf(el),
          path: pathOf(el),
          detail: `ragt ${Math.round(box.right - viewportWidth)}px ueber den rechten Rand`,
        });
      }
      if (box.left < -0.5) {
        spilled.push(el);
        findings.push({
          kind: 'overflow',
          label: labelOf(el),
          path: pathOf(el),
          detail: `ragt ${Math.round(-box.left)}px ueber den linken Rand`,
        });
      }
    }
    // (b) Inhalt wird ABGESCHNITTEN und ist dadurch nicht mehr erreichbar.
    //
    //     Bewusst nur bei `overflow-x: hidden|clip`. Bei `auto|scroll` kann man
    //     wischen, und bei `visible` steht der Inhalt weiterhin da — er ragt nur
    //     ueber seinen Behaelter hinaus, was innerhalb eines gepolsterten
    //     Dialogs voellig unauffaellig ist. Ob dabei etwas aus dem FENSTER
    //     faellt, misst bereits (a); dieselbe Sache hier ein zweites Mal zu
    //     melden waere nur Laerm (so kam der Wochenplan-Kopf mit „348 px in
    //     340 px" herein, obwohl im Bild nichts abgeschnitten war).
    for (const el of Array.from(layer.querySelectorAll('*'))) {
      if (isHidden(el) || isScreenReaderOnly(el)) continue;
      const node = el as HTMLElement;
      if (node.scrollWidth <= node.clientWidth + 1 || node.clientWidth <= 0) continue;
      const style = getComputedStyle(node);
      const overflowX = style.overflowX;
      if (overflowX !== 'hidden' && overflowX !== 'clip') continue;
      // Ein `truncate` mit Auslassungspunkten ist ein gewolltes Mittel: ein
      // langer Name wird gekuerzt statt die Zeile zu sprengen. Gemeldet wird es
      // erst, wenn weniger als die Haelfte uebrig bleibt — dann kuerzt die
      // Zeile nicht mehr, sie loescht (aus „NextCloud · Konto waehlen" wird
      // „Next…", und welcher Anbieter dasteht, ist nicht mehr zu erkennen).
      if (style.textOverflow === 'ellipsis' && node.clientWidth * 2 >= node.scrollWidth) continue;
      // Wo nichts drin ist, geht auch nichts verloren.
      //
      // Diese Pruefung fragt „wird Inhalt abgeschnitten und ist dadurch nicht
      // mehr erreichbar". Inhalt heisst: Text, ein Bedienelement oder ein Bild.
      // Ein Behaelter ohne all das kann nichts einbuessen — was dort ueber die
      // Kante laeuft, ist Zierde, und die abzuschneiden ist gerade der Zweck
      // des `overflow: hidden`.
      //
      // Der Fall, an dem es auffiel: die Spur des unbestimmten Fortschritts-
      // balkens (0.1.41). Ihr Stueck wandert von `-40%` bis `100%` und wird von
      // der Spur beschnitten — genau so gebaut, gemeldet als „499 px in 358 px".
      // Dieselbe Form haben Lade-Kreisel und Schimmer-Platzhalter.
      //
      // Eng genug, um nichts Echtes durchzulassen: jeder wirkliche Befund
      // dieser Art — die abgeschnittene Pillen-Reihe, der halbierte Name —
      // traegt Text oder einen Knopf, sonst waere er nicht der Rede wert.
      const traegtInhalt =
        (node.textContent ?? '').trim() !== '' ||
        node.querySelector(INTERACTIVE + ', img') !== null;
      if (!traegtInhalt) continue;
      // Steht der Grund schon als eigener Befund darunter (ein Knopf ragt aus
      // dem Fenster), waere die Eltern-Zeile nur dieselbe Sache ein zweites
      // Mal — jede Ebene bis zum Dialog wuerde sie noch einmal melden.
      if (spilled.some((child) => node.contains(child))) continue;
      findings.push({
        kind: 'overflow',
        label: labelOf(el),
        path: pathOf(el),
        detail: `Inhalt ${node.scrollWidth}px in ${node.clientWidth}px breitem Behaelter (overflow-x: ${overflowX})`,
      });
    }
  }

  const html = document.documentElement.classList;
  const theme = html.contains('dark') ? 'dark' : html.contains('light') ? 'light' : 'unbestimmt';
  return { layers: layers.length, interactives, theme, findings };
}

/** Misst alle offenen Portal-Ebenen (Dialog, Blatt, Menue). */
export function auditPortals(): AuditResult {
  return auditIn(portalLayers());
}

/** Misst die Ansicht selbst — den Schirm bzw. die Liste im Einhaeng-Punkt. */
export function auditView(): AuditResult {
  return auditIn(viewRoots());
}

/** Der Einstieg, den die Spec ruft: misst, was der Modus vorgibt. */
export function audit(modus: AuditModus): AuditResult {
  return auditIn(auditRoots(modus));
}
