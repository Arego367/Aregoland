/**
 * Eigener QR-Code-Leser, Teil 2: Bild → Matrix (Aufgabe 992b) — ISO/IEC 18004
 *
 * Findet in einem Kamerabild einen QR-Code und liefert seine Modul-Matrix; den
 * Text macht daraus `qr-decode.ts`. Zusammen mit `qr-scanner.ts` (Kamera)
 * ersetzt das die frühere Fremd-Bibliothek `html5-qrcode`.
 *
 * Schritte:
 *  1. Schwarzweiß machen — nicht mit einer festen Schwelle, sondern blockweise
 *     (8×8) nach dem örtlichen Mittelwert. Nur so übersteht die Erkennung
 *     ungleiches Licht: Zimmerlampe von links, Schatten rechts.
 *  2. Die drei Sucher-Marken finden (das 1:1:3:1:1-Muster in den Ecken), erst
 *     zeilenweise, dann senkrecht und waagerecht gegengeprüft.
 *  3. Die drei Marken den Ecken zuordnen (welche ist oben links?) und daraus
 *     Modulgröße und Versionsgröße schätzen.
 *  4. Die Ausricht-Marke unten rechts suchen (ab Version 2) — sie erlaubt die
 *     perspektivische Entzerrung, wenn der Code schräg gehalten wird.
 *  5. Raster über das Bild legen und Modul für Modul ablesen.
 *
 * Rechenaufwand ist bewusst niedrig gehalten (Zeilensprung beim Suchen, Arbeit
 * auf einem Graustufen-Puffer statt auf RGBA): das läuft zehnmal pro Sekunde
 * im selben Faden wie die Oberfläche und darf sie nicht ins Stocken bringen.
 */

export type BitMatrix = {
  width: number;
  height: number;
  /** 1 = dunkel. */
  bits: Uint8Array;
  get(x: number, y: number): boolean;
};

type Point = { x: number; y: number };
type Finder = Point & { moduleSize: number; count: number };

// --- 1. Schwarzweiß ------------------------------------------------------------
const BLOCK = 8;
/** Ist ein Block so einfarbig, gibt es dort kein Muster — Nachbarn entscheiden. */
const MIN_DYNAMIC_RANGE = 24;

/** RGBA → Graustufen (Standard-Gewichtung, ganzzahlig gerechnet). */
export function toGrayscale(data: Uint8ClampedArray | Uint8Array, width: number, height: number): Uint8Array {
  const gray = new Uint8Array(width * height);
  for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
    gray[i] = (data[p] * 306 + data[p + 1] * 601 + data[p + 2] * 117) >> 10;
  }
  return gray;
}

/**
 * Örtliche Schwellwert-Bildung: je 8×8-Block der Mittelwert, danach über die
 * 3×3-Nachbarschaft geglättet. Ein Block ohne Kontrast (einfarbige Fläche)
 * übernimmt eine Schwelle knapp unter seinem Minimum, damit weißes Papier nicht
 * zu Rauschen wird.
 */
export function binarize(gray: Uint8Array, width: number, height: number): BitMatrix {
  const bw = Math.max(1, Math.ceil(width / BLOCK));
  const bh = Math.max(1, Math.ceil(height / BLOCK));
  const averages = new Int32Array(bw * bh);

  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      const x0 = bx * BLOCK;
      const y0 = by * BLOCK;
      const x1 = Math.min(x0 + BLOCK, width);
      const y1 = Math.min(y0 + BLOCK, height);
      let sum = 0;
      let min = 255;
      let max = 0;
      let n = 0;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const v = gray[y * width + x];
          sum += v;
          if (v < min) min = v;
          if (v > max) max = v;
          n++;
        }
      }
      let avg = n > 0 ? sum / n : 128;
      if (max - min <= MIN_DYNAMIC_RANGE) {
        // Einfarbig: eher hell annehmen. Der linke/obere Nachbar weiß mehr.
        avg = min / 2;
        if (by > 0 && bx > 0) {
          const neighbour =
            (averages[(by - 1) * bw + bx] + 2 * averages[by * bw + bx - 1] + averages[(by - 1) * bw + bx - 1]) / 4;
          if (min < neighbour) avg = neighbour;
        }
      }
      averages[by * bw + bx] = avg;
    }
  }

  const bits = new Uint8Array(width * height);
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      // Über die 3×3-Nachbarschaft glätten — harte Blockkanten vermeiden.
      const left = Math.max(0, Math.min(bx, bw - 3));
      const top = Math.max(0, Math.min(by, bh - 3));
      let sum = 0;
      let n = 0;
      for (let dy = 0; dy < 3 && top + dy < bh; dy++) {
        for (let dx = 0; dx < 3 && left + dx < bw; dx++) {
          sum += averages[(top + dy) * bw + left + dx];
          n++;
        }
      }
      const threshold = sum / Math.max(1, n);
      const x0 = bx * BLOCK;
      const y0 = by * BLOCK;
      const x1 = Math.min(x0 + BLOCK, width);
      const y1 = Math.min(y0 + BLOCK, height);
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          if (gray[y * width + x] <= threshold) bits[y * width + x] = 1;
        }
      }
    }
  }

  return {
    width,
    height,
    bits,
    get(x: number, y: number) {
      if (x < 0 || y < 0 || x >= width || y >= height) return false;
      return bits[y * width + x] === 1;
    },
  };
}

// --- 2. Sucher-Marken ----------------------------------------------------------
/** Passen fünf Lauflängen aufs 1:1:3:1:1-Muster? Gibt die Modulgröße zurück. */
function matchFinderRatio(runs: number[]): number | null {
  const total = runs[0] + runs[1] + runs[2] + runs[3] + runs[4];
  if (total < 7) return null;
  const moduleSize = total / 7;
  const tolerance = moduleSize / 2;
  const want = [1, 1, 3, 1, 1];
  for (let i = 0; i < 5; i++) {
    if (Math.abs(runs[i] - want[i] * moduleSize) >= want[i] * tolerance) return null;
  }
  return moduleSize;
}

/**
 * Sucht die Sucher-Marken. Zeilenweise (mit Sprung) nach 1:1:3:1:1, jeder Treffer
 * senkrecht und dann noch einmal waagerecht gegengeprüft. Gleiche Fundstellen
 * werden zusammengefasst und gezählt — echte Marken treffen mehrfach.
 */
export function findFinderPatterns(img: BitMatrix): Finder[] {
  const found: Finder[] = [];
  // Zeilensprung: eine Sucher-Marke ist mindestens 7 Module hoch, wir treffen sie
  // auch, wenn wir nur jede zweite Zeile anschauen. Halbiert die Rechenzeit.
  const skip = Math.max(1, Math.floor(img.height / 240));

  for (let y = skip; y < img.height; y += skip) {
    // Zeile in Lauflängen zerlegen (Farbe wechselt bei jedem Eintrag).
    const runs: number[] = [];
    const starts: number[] = [];
    let colour = img.get(0, y);
    const firstColour = colour;
    let run = 0;
    let start = 0;
    for (let x = 0; x < img.width; x++) {
      const c = img.get(x, y);
      if (c === colour) {
        run++;
      } else {
        runs.push(run);
        starts.push(start);
        colour = c;
        start = x;
        run = 1;
      }
    }
    runs.push(run);
    starts.push(start);

    // Fünf aufeinanderfolgende Läufe, beginnend mit DUNKEL.
    const firstDark = firstColour ? 0 : 1;
    for (let i = firstDark; i + 4 < runs.length; i += 2) {
      const window = [runs[i], runs[i + 1], runs[i + 2], runs[i + 3], runs[i + 4]];
      const moduleSize = matchFinderRatio(window);
      if (moduleSize === null) continue;

      const centerX = starts[i + 2] + window[2] / 2;
      // Obergrenze für die Gegenproben: der mittlere dunkle Lauf ist drei Module
      // breit, senkrecht darf er nicht wesentlich länger sein. Großzügig
      // angesetzt (doppelt), weil die eigentliche Prüfung ohnehin das ganze
      // 1:1:3:1:1-Verhältnis nachrechnet — die Grenze bremst nur das Weglaufen
      // über eine lange schwarze Fläche.
      const maxCount = window[2] * 2;

      const centerY = crossCheckVertical(img, Math.round(centerX), y, maxCount);
      if (centerY === null) continue;
      const refinedX = crossCheckHorizontal(img, Math.round(centerY), Math.round(centerX), maxCount);
      if (refinedX === null) continue;

      // Zu einer schon bekannten Marke dazuzählen oder neu aufnehmen.
      const existing = found.find(
        (f) =>
          Math.abs(f.x - refinedX) < f.moduleSize &&
          Math.abs(f.y - centerY) < f.moduleSize &&
          Math.abs(f.moduleSize - moduleSize) <= Math.max(1, f.moduleSize / 2),
      );
      if (existing) {
        const n = existing.count + 1;
        existing.x = (existing.x * existing.count + refinedX) / n;
        existing.y = (existing.y * existing.count + centerY) / n;
        existing.moduleSize = (existing.moduleSize * existing.count + moduleSize) / n;
        existing.count = n;
      } else {
        found.push({ x: refinedX, y: centerY, moduleSize, count: 1 });
      }
    }
  }
  return found;
}

/** Senkrechte Gegenprobe — liefert die verfeinerte Y-Mitte. */
function crossCheckVertical(img: BitMatrix, x: number, startY: number, maxCount: number): number | null {
  const runs = [0, 0, 0, 0, 0];
  let y = startY;
  while (y >= 0 && img.get(x, y) && runs[2] <= maxCount) { runs[2]++; y--; }
  if (y < 0 || runs[2] > maxCount) return null;
  while (y >= 0 && !img.get(x, y) && runs[1] <= maxCount) { runs[1]++; y--; }
  if (y < 0 || runs[1] > maxCount) return null;
  while (y >= 0 && img.get(x, y) && runs[0] <= maxCount) { runs[0]++; y--; }
  if (runs[0] > maxCount) return null;

  y = startY + 1;
  while (y < img.height && img.get(x, y) && runs[2] <= maxCount) { runs[2]++; y++; }
  if (y >= img.height || runs[2] > maxCount) return null;
  while (y < img.height && !img.get(x, y) && runs[3] <= maxCount) { runs[3]++; y++; }
  if (y >= img.height || runs[3] > maxCount) return null;
  while (y < img.height && img.get(x, y) && runs[4] <= maxCount) { runs[4]++; y++; }
  if (runs[4] > maxCount) return null;

  if (matchFinderRatio(runs) === null) return null;
  // y steht jetzt hinter dem letzten dunklen Lauf: zurückrechnen auf die Mitte.
  return y - runs[4] - runs[3] - runs[2] / 2;
}

/** Waagerechte Gegenprobe — liefert die verfeinerte X-Mitte. */
function crossCheckHorizontal(img: BitMatrix, y: number, startX: number, maxCount: number): number | null {
  const runs = [0, 0, 0, 0, 0];
  let x = startX;
  while (x >= 0 && img.get(x, y) && runs[2] <= maxCount) { runs[2]++; x--; }
  if (x < 0 || runs[2] > maxCount) return null;
  while (x >= 0 && !img.get(x, y) && runs[1] <= maxCount) { runs[1]++; x--; }
  if (x < 0 || runs[1] > maxCount) return null;
  while (x >= 0 && img.get(x, y) && runs[0] <= maxCount) { runs[0]++; x--; }
  if (runs[0] > maxCount) return null;

  x = startX + 1;
  while (x < img.width && img.get(x, y) && runs[2] <= maxCount) { runs[2]++; x++; }
  if (x >= img.width || runs[2] > maxCount) return null;
  while (x < img.width && !img.get(x, y) && runs[3] <= maxCount) { runs[3]++; x++; }
  if (x >= img.width || runs[3] > maxCount) return null;
  while (x < img.width && img.get(x, y) && runs[4] <= maxCount) { runs[4]++; x++; }
  if (runs[4] > maxCount) return null;

  if (matchFinderRatio(runs) === null) return null;
  return x - runs[4] - runs[3] - runs[2] / 2;
}

// --- 3. Ecken zuordnen ---------------------------------------------------------
const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * Wählt aus den Kandidaten das Tripel, das am besten ein rechtwinklig-
 * gleichschenkliges Dreieck bildet (so stehen die drei Sucher-Marken zueinander),
 * und ordnet es den Ecken zu.
 */
export function orderFinders(candidates: Finder[]): { topLeft: Finder; topRight: Finder; bottomLeft: Finder } | null {
  const strong = candidates.filter((c) => c.count >= 2);
  const pool = (strong.length >= 3 ? strong : candidates).slice().sort((a, b) => b.count - a.count).slice(0, 8);
  if (pool.length < 3) return null;

  let best: { score: number; trio: Finder[] } | null = null;
  for (let i = 0; i < pool.length; i++) {
    for (let j = i + 1; j < pool.length; j++) {
      for (let k = j + 1; k < pool.length; k++) {
        const trio = [pool[i], pool[j], pool[k]];
        // Modulgrößen müssen zueinander passen — sonst gehören sie nicht zusammen.
        const sizes = trio.map((t) => t.moduleSize);
        const avgSize = (sizes[0] + sizes[1] + sizes[2]) / 3;
        const sizeSpread = Math.max(...sizes.map((s) => Math.abs(s - avgSize))) / avgSize;
        if (sizeSpread > 0.5) continue;

        // Die längste Seite ist die Hypotenuse; die Ecke ihr gegenüber ist oben links.
        const d01 = dist(trio[0], trio[1]);
        const d02 = dist(trio[0], trio[2]);
        const d12 = dist(trio[1], trio[2]);
        const longest = Math.max(d01, d02, d12);
        const [legA, legB] = longest === d01 ? [d02, d12] : longest === d02 ? [d01, d12] : [d01, d02];
        if (legA < 1 || legB < 1) continue;

        // Gleichschenklig (beide Katheten gleich) und rechtwinklig (Pythagoras).
        const legRatio = Math.abs(legA - legB) / Math.max(legA, legB);
        const rightAngle = Math.abs(legA * legA + legB * legB - longest * longest) / (longest * longest);
        const score = legRatio + rightAngle + sizeSpread;
        if (legRatio > 0.35 || rightAngle > 0.35) continue;
        if (!best || score < best.score) best = { score, trio };
      }
    }
  }
  if (!best) return null;

  const [a, b, c] = best.trio;
  const dAB = dist(a, b);
  const dAC = dist(a, c);
  const dBC = dist(b, c);
  let topLeft: Finder;
  let p1: Finder;
  let p2: Finder;
  if (dBC >= dAB && dBC >= dAC) { topLeft = a; p1 = b; p2 = c; }
  else if (dAC >= dAB && dAC >= dBC) { topLeft = b; p1 = a; p2 = c; }
  else { topLeft = c; p1 = a; p2 = b; }

  // Kreuzprodukt entscheidet, welcher der beiden oben rechts liegt. ACHTUNG:
  // im Bild wächst y nach UNTEN. Zeigt topLeft→p1 nach rechts und topLeft→p2
  // nach unten, ist das Kreuzprodukt POSITIV — dann ist p1 oben rechts.
  // (Mit umgekehrtem Vorzeichen kämen topRight und bottomLeft vertauscht heraus,
  // und das abgelesene Raster wäre an der Diagonalen gespiegelt.)
  const cross = (p1.x - topLeft.x) * (p2.y - topLeft.y) - (p1.y - topLeft.y) * (p2.x - topLeft.x);
  const [topRight, bottomLeft] = cross > 0 ? [p1, p2] : [p2, p1];
  return { topLeft, topRight, bottomLeft };
}

// --- 3b. Modulgröße entlang der Verbindungslinie -------------------------------
/**
 * Misst die Länge des Laufs dunkel→hell→dunkel von (fromX, fromY) in Richtung
 * (toX, toY). Läuft auf einer Bresenham-Geraden, damit die Messung in JEDER
 * Richtung gleich gut ist.
 *
 * Das ist der Grund für den ganzen Aufwand: die Modulgröße aus dem zeilenweisen
 * Suchen ist nur richtig, solange der Code gerade im Bild liegt. Bei 45° Drehung
 * schneidet eine Bildzeile die Module diagonal und misst sie um das
 * Wurzel-Zwei-fache zu breit — die Versionsgröße käme dann um mehrere Stufen
 * falsch heraus, und der Code wäre gar nicht mehr lesbar. Entlang der
 * Verbindungslinie zweier Sucher-Marken gemessen, spielt die Drehung keine Rolle.
 *
 * `NaN`, wenn der Lauf nicht vollständig im Bild liegt.
 */
function blackWhiteBlackRun(img: BitMatrix, fromX: number, fromY: number, toX: number, toY: number): number {
  const steep = Math.abs(toY - fromY) > Math.abs(toX - fromX);
  let fx = fromX, fy = fromY, tx = toX, ty = toY;
  if (steep) { [fx, fy] = [fromY, fromX]; [tx, ty] = [toY, toX]; }

  const dx = Math.abs(tx - fx);
  const dy = Math.abs(ty - fy);
  let error = -dx / 2;
  const xstep = fx < tx ? 1 : -1;
  const ystep = fy < ty ? 1 : -1;

  let state = 0; // 0 = im ersten Dunkel, 1 = im Hell, 2 = im zweiten Dunkel
  const xLimit = tx + xstep;
  let y = fy;
  for (let x = fx; x !== xLimit; x += xstep) {
    const realX = steep ? y : x;
    const realY = steep ? x : y;
    if ((state === 1) === img.get(realX, realY)) {
      if (state === 2) return Math.hypot(x - fx, y - fy);
      state++;
    }
    error += dy;
    if (error > 0) {
      if (y === ty) break;
      y += ystep;
      error -= dx;
    }
  }
  if (state === 2) return Math.hypot(tx + xstep - fx, ty - fy);
  return NaN;
}

/** Derselbe Lauf in beide Richtungen — ergibt die volle Breite der Sucher-Marke. */
function blackWhiteBlackRunBothWays(img: BitMatrix, fromX: number, fromY: number, toX: number, toY: number): number {
  const forward = blackWhiteBlackRun(img, fromX, fromY, toX, toY);

  // Gegenrichtung, am Bildrand abgeschnitten (sonst läuft die Gerade heraus).
  let scale = 1;
  let otherToX = fromX - (toX - fromX);
  if (otherToX < 0) { scale = fromX / (fromX - otherToX); otherToX = 0; }
  else if (otherToX >= img.width) { scale = (img.width - 1 - fromX) / (otherToX - fromX); otherToX = img.width - 1; }
  let otherToY = Math.round(fromY - (toY - fromY) * scale);
  scale = 1;
  if (otherToY < 0) { scale = fromY / (fromY - otherToY); otherToY = 0; }
  else if (otherToY >= img.height) { scale = (img.height - 1 - fromY) / (otherToY - fromY); otherToY = img.height - 1; }
  otherToX = Math.round(fromX + (otherToX - fromX) * scale);

  const backward = blackWhiteBlackRun(img, fromX, fromY, otherToX, otherToY);
  // Das Pixel in der Mitte zählt in beiden Läufen mit — einmal abziehen.
  return forward + backward - 1;
}

/**
 * Modulgröße zwischen zwei Sucher-Marken: an beiden Enden die 7-Modul-Breite
 * messen und mitteln. `NaN`, wenn keine Messung gelingt.
 */
function moduleSizeBetween(img: BitMatrix, a: Point, b: Point): number {
  const one = blackWhiteBlackRunBothWays(img, Math.round(a.x), Math.round(a.y), Math.round(b.x), Math.round(b.y));
  const two = blackWhiteBlackRunBothWays(img, Math.round(b.x), Math.round(b.y), Math.round(a.x), Math.round(a.y));
  if (Number.isNaN(one)) return two / 7;
  if (Number.isNaN(two)) return one / 7;
  return (one + two) / 14;
}

// --- 4. Ausricht-Marke ---------------------------------------------------------
/** Sind drei Lauflängen je etwa ein Modul breit (1:1:1)? */
function matchAlignmentRatio(runs: number[], moduleSize: number): boolean {
  const tolerance = moduleSize / 2;
  for (let i = 0; i < 3; i++) {
    if (Math.abs(runs[i] - moduleSize) >= tolerance) return false;
  }
  return true;
}

/** Das Aussehen der 5×5-Ausricht-Marke: Rand dunkel, Ring hell, Mitte dunkel. */
const ALIGNMENT_SHAPE = [
  [1, 1, 1, 1, 1],
  [1, 0, 0, 0, 1],
  [1, 0, 1, 0, 1],
  [1, 0, 0, 0, 1],
  [1, 1, 1, 1, 1],
];

/**
 * Prüft, ob an (cx, cy) wirklich eine Ausricht-Marke steht — durch Abtasten
 * aller 25 Module und Vergleich mit dem Soll-Bild.
 *
 * Diese Prüfung ist der Kern: das bloße Lauflängen-Muster (ein Modul dunkel,
 * eins hell, eins dunkel) kommt im Datenfeld ständig vor. Erst die volle Form
 * unterscheidet die echte Marke von einem zufälligen Datenmuster. Ein falscher
 * Treffer wäre schlimmer als gar keiner — er verbiegt eine Entzerrung, die
 * sonst richtig gewesen wäre.
 */
function looksLikeAlignment(img: BitMatrix, cx: number, cy: number, moduleSize: number): boolean {
  let wrong = 0;
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      const x = Math.round(cx + dx * moduleSize);
      const y = Math.round(cy + dy * moduleSize);
      if (x < 0 || y < 0 || x >= img.width || y >= img.height) return false;
      const want = ALIGNMENT_SHAPE[dy + 2][dx + 2] === 1;
      if (img.get(x, y) !== want) wrong++;
    }
  }
  // Zwei Ausreißer bleiben erlaubt (Rauschen, halbe Pixel an den Kanten).
  return wrong <= 2;
}

/**
 * Sucht in einem Fenster um (estX, estY) die 5×5-Ausricht-Marke.
 *
 * Wichtig ist die Strenge: eine Linie durch die Mitte der Marke schneidet
 * dunkel-hell-dunkel-hell-dunkel, jeweils EIN Modul breit (1:1:1:1:1). Genau
 * dieses Muster wird waagerecht gesucht und senkrecht gegengeprüft. Eine
 * lockerere Prüfung (etwa „ein einzelnes dunkles Modul") trifft im Datenfeld
 * DAUERND — und ein falscher Treffer ist schlimmer als gar keiner, weil er die
 * Entzerrung verbiegt, die sonst richtig gewesen wäre.
 *
 * `null` heißt nur „hier nicht gefunden" — der Aufrufer rechnet dann ohne
 * perspektivische Entzerrung weiter.
 */
function findAlignment(img: BitMatrix, estX: number, estY: number, moduleSize: number, radius: number): Point | null {
  const left = Math.max(0, Math.floor(estX - radius));
  const right = Math.min(img.width - 1, Math.ceil(estX + radius));
  const top = Math.max(0, Math.floor(estY - radius));
  const bottom = Math.min(img.height - 1, Math.ceil(estY + radius));
  if (right - left < moduleSize * 5 || bottom - top < moduleSize * 5) return null;

  let bestPoint: Point | null = null;
  let bestDist = Infinity;

  for (let y = top; y <= bottom; y++) {
    // Zeilenabschnitt in Lauflängen zerlegen.
    const runs: number[] = [];
    const starts: number[] = [];
    let colour = img.get(left, y);
    const firstColour = colour;
    let run = 0;
    let start = left;
    for (let x = left; x <= right; x++) {
      const c = img.get(x, y);
      if (c === colour) run++;
      else {
        runs.push(run);
        starts.push(start);
        colour = c;
        start = x;
        run = 1;
      }
    }
    runs.push(run);
    starts.push(start);

    // Gesucht ist der INNERE Teil der Marke: hell, dunkel (Mitte), hell. Der
    // äußere Rand taugt nicht als Anker — er grenzt ans Datenfeld und seine
    // Lauflänge wird von einem zufällig dunklen Nachbarmodul verlängert.
    for (let i = firstColour ? 1 : 0; i + 2 < runs.length; i += 2) {
      const window = [runs[i], runs[i + 1], runs[i + 2]];
      if (!matchAlignmentRatio(window, moduleSize)) continue;

      const cx = starts[i + 1] + window[1] / 2;
      const cy = crossCheckAlignmentVertical(img, Math.round(cx), y, moduleSize);
      if (cy === null) continue;
      // Für die Form-Prüfung die ÖRTLICHE Modulbreite nehmen, nicht die
      // mittlere des ganzen Codes: bei schräg gehaltenem Code ist ein Modul
      // unten rechts deutlich schmaler als oben links, und mit dem Mittelwert
      // träfe das Abtastraster die Marke nicht mehr.
      const localModule = (window[0] + window[1] + window[2]) / 3;
      if (!looksLikeAlignment(img, cx, cy, localModule)) continue;

      const d = Math.hypot(cx - estX, cy - estY);
      if (d < bestDist) {
        bestDist = d;
        bestPoint = { x: cx, y: cy };
      }
    }
  }
  return bestPoint;
}

/**
 * Senkrechte Gegenprobe der Ausricht-Marke — hell, dunkel (Mitte), hell.
 * `startY` liegt im dunklen Mittelmodul; von dort wird nach oben und unten
 * gezählt. Liefert die verfeinerte Y-Mitte.
 */
function crossCheckAlignmentVertical(img: BitMatrix, x: number, startY: number, moduleSize: number): number | null {
  const maxCount = Math.ceil(moduleSize * 2);
  const runs = [0, 0, 0]; // [0] = hell oben, [1] = dunkle Mitte, [2] = hell unten
  let y = startY;
  while (y >= 0 && img.get(x, y) && runs[1] <= maxCount) { runs[1]++; y--; }
  if (y < 0 || runs[1] > maxCount) return null;
  while (y >= 0 && !img.get(x, y) && runs[0] <= maxCount) { runs[0]++; y--; }
  if (runs[0] > maxCount) return null;

  y = startY + 1;
  while (y < img.height && img.get(x, y) && runs[1] <= maxCount) { runs[1]++; y++; }
  if (y >= img.height || runs[1] > maxCount) return null;
  const darkEnd = y;
  while (y < img.height && !img.get(x, y) && runs[2] <= maxCount) { runs[2]++; y++; }
  if (runs[2] > maxCount) return null;

  if (!matchAlignmentRatio(runs, moduleSize)) return null;
  return darkEnd - runs[1] / 2;
}

// --- 5. Entzerren und ablesen --------------------------------------------------
type Transform = {
  a11: number; a12: number; a13: number;
  a21: number; a22: number; a23: number;
  a31: number; a32: number; a33: number;
};

/** Abbildung vom Einheitsquadrat auf ein beliebiges Viereck. */
function squareToQuad(
  x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, x3: number, y3: number,
): Transform {
  const dx3 = x0 - x1 + x2 - x3;
  const dy3 = y0 - y1 + y2 - y3;
  if (dx3 === 0 && dy3 === 0) {
    // Sonderfall Parallelogramm — keine Perspektive, reine Affin-Abbildung.
    return { a11: x1 - x0, a21: x2 - x1, a31: x0, a12: y1 - y0, a22: y2 - y1, a32: y0, a13: 0, a23: 0, a33: 1 };
  }
  const dx1 = x1 - x2;
  const dx2 = x3 - x2;
  const dy1 = y1 - y2;
  const dy2 = y3 - y2;
  const denominator = dx1 * dy2 - dx2 * dy1;
  const a13 = (dx3 * dy2 - dx2 * dy3) / denominator;
  const a23 = (dx1 * dy3 - dx3 * dy1) / denominator;
  return {
    a11: x1 - x0 + a13 * x1, a21: x3 - x0 + a23 * x3, a31: x0,
    a12: y1 - y0 + a13 * y1, a22: y3 - y0 + a23 * y3, a32: y0,
    a13, a23, a33: 1,
  };
}

/** Adjunkte = Umkehrabbildung bis auf einen Faktor (der sich beim Teilen kürzt). */
function adjoint(t: Transform): Transform {
  return {
    a11: t.a22 * t.a33 - t.a23 * t.a32,
    a21: t.a23 * t.a31 - t.a21 * t.a33,
    a31: t.a21 * t.a32 - t.a22 * t.a31,
    a12: t.a13 * t.a32 - t.a12 * t.a33,
    a22: t.a11 * t.a33 - t.a13 * t.a31,
    a32: t.a12 * t.a31 - t.a11 * t.a32,
    a13: t.a12 * t.a23 - t.a13 * t.a22,
    a23: t.a13 * t.a21 - t.a11 * t.a23,
    a33: t.a11 * t.a22 - t.a12 * t.a21,
  };
}

function multiply(a: Transform, b: Transform): Transform {
  return {
    a11: a.a11 * b.a11 + a.a21 * b.a12 + a.a31 * b.a13,
    a21: a.a11 * b.a21 + a.a21 * b.a22 + a.a31 * b.a23,
    a31: a.a11 * b.a31 + a.a21 * b.a32 + a.a31 * b.a33,
    a12: a.a12 * b.a11 + a.a22 * b.a12 + a.a32 * b.a13,
    a22: a.a12 * b.a21 + a.a22 * b.a22 + a.a32 * b.a23,
    a32: a.a12 * b.a31 + a.a22 * b.a32 + a.a32 * b.a33,
    a13: a.a13 * b.a11 + a.a23 * b.a12 + a.a33 * b.a13,
    a23: a.a13 * b.a21 + a.a23 * b.a22 + a.a33 * b.a23,
    a33: a.a13 * b.a31 + a.a23 * b.a32 + a.a33 * b.a33,
  };
}

function quadToQuad(src: number[], dst: number[]): Transform {
  const s = squareToQuad(src[0], src[1], src[2], src[3], src[4], src[5], src[6], src[7]);
  const d = squareToQuad(dst[0], dst[1], dst[2], dst[3], dst[4], dst[5], dst[6], dst[7]);
  return multiply(d, adjoint(s));
}

function apply(t: Transform, x: number, y: number): Point {
  const denominator = t.a13 * x + t.a23 * y + t.a33;
  return {
    x: (t.a11 * x + t.a21 * y + t.a31) / denominator,
    y: (t.a12 * x + t.a22 * y + t.a32) / denominator,
  };
}

/** Bis hierher wird die vierte Ecke höchstens verschoben (in Modulen). */
const CORNER_SEARCH_RADIUS = 1.5;
/** Schrittweite dieser Suche (in Modulen). */
const CORNER_SEARCH_STEP = 0.5;
/** Nur für kleine Codes — größere haben eine Ausricht-Marke und brauchen sie nicht. */
const CORNER_SEARCH_MAX_DIMENSION = 45;

/**
 * Findet in einem schwarzweißen Bild einen QR-Code und liefert nacheinander
 * MEHRERE Deutungen seines Modul-Rasters — beste zuerst.
 *
 * Warum mehrere: an drei Stellen ist die Erkennung eine Schätzung, und jede
 * kann danebenliegen.
 *  • Die Ausricht-Marke: wird eine gefunden, ist die Entzerrung damit fast
 *    immer besser — aber ein Fehl-Treffer verbiegt sie. Also kommt die Deutung
 *    ohne sie als Rückfall mit.
 *  • Die Versionsgröße: aus der Modulgröße gerechnet, die bei weichen Kanten
 *    leicht danebenliegt. Also werden auch die Nachbargrößen probiert.
 *  • Die vierte Ecke bei Version 1: dort gibt es GAR KEINE Ausricht-Marke, und
 *    ohne sie ist nur ein Parallelogramm annehmbar — ein schräg gehaltener Code
 *    ist aber perspektivisch verzerrt. Weil genau diese zwei Freiheitsgrade in
 *    der Lage der vierten Ecke stecken, wird sie in kleinen Schritten abgesucht.
 *    Das ist kein Raten ins Blaue: der Suchraum IST die Perspektive.
 *    Ausgerechnet die Kontakt-Kurzcodes sind Version 1 — der häufigste Scan.
 *
 * Das ist gefahrlos, weil das Lesen streng prüft: Format-Information und
 * Fehlerkorrektur müssen aufgehen, sonst wird die Deutung verworfen. Eine
 * falsche Deutung liefert nie falschen Text, sie kostet nur Rechenzeit — und
 * die auch nur dann, wenn die vorherigen nicht schon gepasst haben (die
 * Deutungen entstehen erst beim Abholen).
 *
 * Nichts geliefert = in diesem Bild nichts zu finden. Der nächste Kamera-Rahmen
 * versucht es neu, ein Fehlschlag kostet nichts.
 */
export function* detectQrMatrices(img: BitMatrix): Generator<boolean[][]> {
  const ordered = orderFinders(findFinderPatterns(img));
  if (!ordered) return;
  const { topLeft, topRight, bottomLeft } = ordered;

  // Modulgröße bevorzugt entlang der Verbindungslinien messen (drehungsfest);
  // schlägt das fehl, bleibt der Mittelwert aus der Sucher-Erkennung.
  const fromFinders = (topLeft.moduleSize + topRight.moduleSize + bottomLeft.moduleSize) / 3;
  const alongTop = moduleSizeBetween(img, topLeft, topRight);
  const alongLeft = moduleSizeBetween(img, topLeft, bottomLeft);
  const measured = [alongTop, alongLeft].filter((v) => Number.isFinite(v) && v >= 1);
  const moduleSize = measured.length > 0 ? measured.reduce((a, b) => a + b, 0) / measured.length : fromFinders;
  if (!(moduleSize >= 1)) return;

  // Versionsgröße aus beiden Kanten schätzen. Der Wert ist NICHT sicher: die
  // Modulgröße stammt aus den Sucher-Marken und liegt bei weichen Kanten leicht
  // daneben (wenige Prozent) — über 50 Module hinweg reicht das für einen
  // Fehlgriff um eine ganze Version. Darum wird nicht auf EINE Größe geraten,
  // sondern die nächstgelegene und ihre beiden Nachbarn durchprobiert. Falsch
  // geratene Größen fallen später beim Lesen sicher durch (Format-Information
  // und Fehlerkorrektur müssen aufgehen), kosten also nur Rechenzeit.
  const estimated = (dist(topLeft, topRight) / moduleSize + dist(topLeft, bottomLeft) / moduleSize) / 2 + 7;
  const nearest = Math.round((estimated - 17) / 4) * 4 + 17;
  const dimensions = [nearest, nearest - 4, nearest + 4].filter(
    (d) => d >= 21 && d <= 177 && Math.abs(d - estimated) <= 6,
  );
  if (dimensions.length === 0) return;

  // Vierte Ecke ohne Ausricht-Marke: die gedachte Parallelogramm-Ecke.
  const estBottomRightX = topRight.x - topLeft.x + bottomLeft.x;
  const estBottomRightY = topRight.y - topLeft.y + bottomLeft.y;

  /** Eine Deutung: Raster über das Bild legen und Modul für Modul ablesen. */
  const sample = (dimension: number, bottomRight: Point, srcBottomRight: number): boolean[][] | null => {
    const transform = quadToQuad(
      [3.5, 3.5, dimension - 3.5, 3.5, srcBottomRight, srcBottomRight, 3.5, dimension - 3.5],
      [topLeft.x, topLeft.y, topRight.x, topRight.y, bottomRight.x, bottomRight.y, bottomLeft.x, bottomLeft.y],
    );
    const matrix: boolean[][] = [];
    for (let y = 0; y < dimension; y++) {
      const row = new Array<boolean>(dimension);
      for (let x = 0; x < dimension; x++) {
        const p = apply(transform, x + 0.5, y + 0.5);
        // Punkt außerhalb des Bildes = keine brauchbare Deutung.
        if (!(p.x >= 0 && p.y >= 0 && p.x < img.width && p.y < img.height)) return null;
        row[x] = img.get(Math.round(p.x), Math.round(p.y));
      }
      matrix.push(row);
    }
    return matrix;
  };

  // Runde 1 — die naheliegenden Deutungen, für jede Größenschätzung.
  for (const dimension of dimensions) {
    const version = (dimension - 17) / 4;

    if (version >= 2) {
      // Die Ausricht-Marke sitzt 3 Module weiter innen als die gedachte vierte Ecke.
      const pull = 1 - 3 / (dimension - 7);
      const estX = topLeft.x + pull * (estBottomRightX - topLeft.x);
      const estY = topLeft.y + pull * (estBottomRightY - topLeft.y);
      let hit: Point | null = null;
      for (const factor of [4, 8]) {
        hit = findAlignment(img, estX, estY, moduleSize, moduleSize * factor);
        if (hit) break;
      }
      if (hit) {
        const withAlignment = sample(dimension, hit, dimension - 6.5);
        if (withAlignment) yield withAlignment;
      }
    }

    const withoutAlignment = sample(dimension, { x: estBottomRightX, y: estBottomRightY }, dimension - 3.5);
    if (withoutAlignment) yield withoutAlignment;
  }

  // Runde 2 — die vierte Ecke absuchen (Perspektive bei kleinen Codes). Läuft
  // nur, wenn oben nichts gepasst hat; der Aufrufer holt dann einfach weiter ab.
  // Die Mitte (0/0) ist schon in Runde 1 abgehandelt und wird übersprungen.
  for (const dimension of dimensions) {
    if (dimension > CORNER_SEARCH_MAX_DIMENSION) continue;
    for (let dy = -CORNER_SEARCH_RADIUS; dy <= CORNER_SEARCH_RADIUS; dy += CORNER_SEARCH_STEP) {
      for (let dx = -CORNER_SEARCH_RADIUS; dx <= CORNER_SEARCH_RADIUS; dx += CORNER_SEARCH_STEP) {
        if (dx === 0 && dy === 0) continue;
        const shifted = sample(
          dimension,
          { x: estBottomRightX + dx * moduleSize, y: estBottomRightY + dy * moduleSize },
          dimension - 3.5,
        );
        if (shifted) yield shifted;
      }
    }
  }
}
