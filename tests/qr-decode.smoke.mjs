// Korrektheits-Regression Aufgabe 992b — unser eigener QR-Leser.
//
// Worum es geht: Seit 992b lesen wir QR-Codes selbst (qr-detect.ts findet den
// Code im Kamerabild, qr-decode.ts macht Text daraus). Benutzt wird das beim
// Kontakt-Koppeln und beim Kind-Verknüpfen — also genau da, wo eine falsch
// gelesene Kennung den falschen Menschen ins Adressbuch holt.
//
// Deshalb prüft dieser Lauf ZWEI Dinge, und das zweite ist das wichtigere:
//   1. Wird gelesen, was dasteht? (Rundlauf gegen unseren eigenen Erzeuger,
//      über alle Fehlerkorrektur-Stufen und einen weiten Versionsbereich.)
//   2. Wird bei Schaden LIEBER NICHTS geliefert als etwas Falsches? Ein
//      Fehlschlag ist harmlos — das nächste Kamerabild kommt in 100 ms. Ein
//      falsch gelesener Koppel-Code ist es nicht.
//
// Die Bilder entstehen im Test selbst: die Matrix wird zu Bildpunkten gerechnet
// (Skalierung, Ruhezone, Rauschen, ungleiches Licht, Drehung, Kippung), damit
// hier wirklich die BILD-Erkennung läuft und nicht nur die Bit-Rechnung.
//
// Geprüft:
//   1. Rundlauf Erzeuger → Leser über alle vier Stufen und Versionen 1–39.
//   2. Die echten Nutzlast-Formen der App (Kontakt, Kind, Gerät, Haus, Thema).
//   3. Fehlerkorrektur stellt beschädigte Codes wieder her.
//   4. KEIN falscher Text bei schwerem Schaden (300 Durchgänge).
//   5. Bild-Erkennung: sauber, klein, im 640×480-Rahmen, nicht mittig.
//   6. Störungen: Rauschen, schwacher Kontrast, ungleiches Licht.
//   7. Gedrehte Codes (15°, 45°, 90°, 135°).
//   8. Schräg gehaltene Codes (10°, 20°, 30°) — der Praxis-Fall.
//   9. Ein invertierter Code wird NICHT gelesen (der Leser rät nicht).
//  10. Rechenzeit je Bild bleibt im Rahmen für zehn Bilder je Sekunde.
//  11. Die Kamera-Schicht: Bild abgegriffen, Fund gemeldet — und die Kamera beim
//      Aufhören wirklich losgelassen (an nachgestellter Browser-Umgebung).
//
// Lauf: npx tsx tests/qr-decode.smoke.mjs

import { encodeQr } from "../src/app/lib/qr-encode.ts";
import { decodeQrMatrix, decodeQrFromImage } from "../src/app/lib/qr-decode.ts";

// ── Hilfen: Matrix → Bildpunkte ─────────────────────────────────────────────

/** Projektive Abbildung Einheitsquadrat → Viereck (das, was eine Kamera sieht). */
function squareToQuad(x0, y0, x1, y1, x2, y2, x3, y3) {
  const dx3 = x0 - x1 + x2 - x3;
  const dy3 = y0 - y1 + y2 - y3;
  if (dx3 === 0 && dy3 === 0) {
    return { a11: x1 - x0, a21: x2 - x1, a31: x0, a12: y1 - y0, a22: y2 - y1, a32: y0, a13: 0, a23: 0, a33: 1 };
  }
  const dx1 = x1 - x2, dx2 = x3 - x2, dy1 = y1 - y2, dy2 = y3 - y2;
  const den = dx1 * dy2 - dx2 * dy1;
  const a13 = (dx3 * dy2 - dx2 * dy3) / den;
  const a23 = (dx1 * dy3 - dx3 * dy1) / den;
  return {
    a11: x1 - x0 + a13 * x1, a21: x3 - x0 + a23 * x3, a31: x0,
    a12: y1 - y0 + a13 * y1, a22: y3 - y0 + a23 * y3, a32: y0, a13, a23, a33: 1,
  };
}
const adjoint = (t) => ({
  a11: t.a22 * t.a33 - t.a23 * t.a32, a21: t.a23 * t.a31 - t.a21 * t.a33, a31: t.a21 * t.a32 - t.a22 * t.a31,
  a12: t.a13 * t.a32 - t.a12 * t.a33, a22: t.a11 * t.a33 - t.a13 * t.a31, a32: t.a12 * t.a31 - t.a11 * t.a32,
  a13: t.a12 * t.a23 - t.a13 * t.a22, a23: t.a13 * t.a21 - t.a11 * t.a23, a33: t.a11 * t.a22 - t.a12 * t.a21,
});
const applyT = (t, x, y) => {
  const d = t.a13 * x + t.a23 * y + t.a33;
  return { x: (t.a11 * x + t.a21 * y + t.a31) / d, y: (t.a12 * x + t.a22 * y + t.a32) / d };
};

/** Achsenparallel zeichnen: Skalierung + Ruhezone, optional Rauschen/Kontrast. */
function render(matrix, { scale = 4, quiet = 4, w = 0, h = 0, ox = -1, oy = -1, dark = 0, light = 255, noise = 0, seed = 7 } = {}) {
  const n = matrix.length;
  const codePx = n * scale;
  const width = w || codePx + quiet * scale * 2;
  const height = h || width;
  const data = new Uint8ClampedArray(width * height * 4);
  let s = seed;
  const rnd = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const x0 = ox >= 0 ? ox : Math.floor((width - codePx) / 2);
  const y0 = oy >= 0 ? oy : Math.floor((height - codePx) / 2);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const mx = Math.floor((x - x0) / scale);
      const my = Math.floor((y - y0) / scale);
      const isDark = mx >= 0 && my >= 0 && mx < n && my < n && matrix[my][mx];
      let v = isDark ? dark : light;
      if (noise) v = Math.max(0, Math.min(255, v + (rnd() - 0.5) * 2 * noise));
      const p = (y * width + x) * 4;
      data[p] = data[p + 1] = data[p + 2] = v;
      data[p + 3] = 255;
    }
  }
  return { data, width, height };
}

/** Perspektivisch zeichnen (Rückwärts-Abtastung, weiche Kanten wie bei einer Kamera). */
function renderWarped(matrix, corners, W, quiet = 4) {
  const n = matrix.length;
  const total = n + quiet * 2;
  const inv = adjoint(squareToQuad(
    corners[0].x, corners[0].y, corners[1].x, corners[1].y,
    corners[2].x, corners[2].y, corners[3].x, corners[3].y,
  ));
  const data = new Uint8ClampedArray(W * W * 4);
  for (let y = 0; y < W; y++) {
    for (let x = 0; x < W; x++) {
      let sum = 0;
      for (const [ddx, ddy] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]]) {
        const q = applyT(inv, x + ddx, y + ddy);
        let v = 255;
        if (q.x >= 0 && q.y >= 0 && q.x < 1 && q.y < 1) {
          const mx = Math.floor(q.x * total) - quiet;
          const my = Math.floor(q.y * total) - quiet;
          if (mx >= 0 && my >= 0 && mx < n && my < n && matrix[my][mx]) v = 0;
        }
        sum += v;
      }
      const p = (y * W + x) * 4;
      data[p] = data[p + 1] = data[p + 2] = Math.round(sum / 4);
      data[p + 3] = 255;
    }
  }
  return { data, width: W, height: W };
}

/** Ecken eines um `deg` gedrehten Quadrats. */
const rotated = (deg, S, W) => {
  const r = (deg * Math.PI) / 180, h = S / 2, c = W / 2;
  return [[-h, -h], [h, -h], [h, h], [-h, h]].map(([X, Y]) => ({
    x: c + X * Math.cos(r) - Y * Math.sin(r), y: c + X * Math.sin(r) + Y * Math.cos(r),
  }));
};
/** Ecken einer um `deg` gekippten Ebene (Blick von schräg), Brennweite 900 px. */
const tilted = (deg, S, W) => {
  const r = (deg * Math.PI) / 180, f = 900, h = S / 2, c = W / 2;
  return [[-h, -h], [h, -h], [h, h], [-h, h]].map(([X, Y]) => {
    const s = f / (f + X * Math.sin(r));
    return { x: c + X * Math.cos(r) * s, y: c + Y * s };
  });
};

/** Ungleiches Licht: von links nach rechts abdunkeln. */
function shade(img, strength = 0.55) {
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const p = (y * img.width + x) * 4;
      const v = Math.round(img.data[p] * (1 - strength * (x / img.width)));
      img.data[p] = img.data[p + 1] = img.data[p + 2] = v;
    }
  }
  return img;
}

// ── Prüf-Hilfen ─────────────────────────────────────────────────────────────
function assert(cond, label) {
  if (!cond) throw new Error(`FAIL ${label}`);
}
function assertEq(actual, expected, label) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`FAIL ${label}:\n  erwartet: ${e}\n  bekommen: ${a}`);
}
function assertReads(img, want, label) {
  const got = decodeQrFromImage(img.data, img.width, img.height);
  if (got !== want) {
    throw new Error(`FAIL ${label}: ${got === null ? "nicht erkannt" : `falsch gelesen (${JSON.stringify(String(got).slice(0, 50))})`}`);
  }
}

// Deterministischer Zufall — ein Fehlschlag bleibt reproduzierbar.
let seed = 20260811;
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;

/** `n` Module irgendwo im Datenbereich umkippen (Kratzer/Schmutz nachstellen). */
function damage(matrix, n) {
  const out = matrix.map((r) => r.slice());
  const size = out.length;
  for (let i = 0; i < n; i++) {
    const y = 10 + Math.floor(rnd() * (size - 12));
    const x = 10 + Math.floor(rnd() * (size - 12));
    out[y][x] = !out[y][x];
  }
  return out;
}

let failed = false;
try {
  const LEVELS = ["L", "M", "Q", "H"];

  // ── 1) Rundlauf Erzeuger → Leser ──────────────────────────────────────────
  {
    const texts = [
      "HALLO",
      "Grüße aus Aregoland — äöüß 😀",
      "1234567890".repeat(3),
      "AG1:" + "x".repeat(400),
      "A".repeat(1200),
    ];
    let maxVersion = 0;
    for (const ecl of LEVELS) {
      for (const text of texts) {
        const m = encodeQr(text, ecl);
        maxVersion = Math.max(maxVersion, (m.length - 17) / 4);
        assert(decodeQrMatrix(m) === text, `1 Rundlauf ${ecl} / ${text.slice(0, 12)}…`);
      }
    }
    assert(maxVersion >= 39, `1 Versionsbereich zu schmal (nur bis v${maxVersion})`);
    console.log(`  ok: 1 Rundlauf über alle vier Stufen bis Version ${maxVersion}`);
  }

  // ── 2) Die echten Nutzlast-Formen der App ─────────────────────────────────
  {
    const real = {
      "Kontakt-Kurzcode": "AG1c:AB12CD34",
      "Kind-Verknüpfung": "AG1k:AL-1234-5678",
      "Geräte-Kopplung": "AG1d:" + "x".repeat(120),
      "Haus-Einladung": "AG1s:" + "y".repeat(80),
      "Thema teilen": "https://app.aregoland.eu/t#" + "z".repeat(150),
    };
    for (const [name, value] of Object.entries(real)) {
      const m = encodeQr(value, "M");
      assert(decodeQrMatrix(m) === value, `2 ${name} (Matrix)`);
      assertReads(render(m, { scale: 4 }), value, `2 ${name} (Bild)`);
    }
    console.log(`  ok: 2 Alle ${Object.keys(real).length} echten Nutzlast-Formen werden gelesen`);
  }

  // ── 3) Fehlerkorrektur ────────────────────────────────────────────────────
  {
    const text = "AG1c:" + "DatenDatenDaten".repeat(8);
    for (const ecl of LEVELS) {
      const m = encodeQr(text, ecl);
      for (const n of [1, 3, 6]) {
        assert(decodeQrMatrix(damage(m, n)) === text, `3 ${ecl}: ${n} Modul-Fehler nicht behoben`);
      }
    }
    console.log("  ok: 3 Fehlerkorrektur stellt beschädigte Codes wieder her");
  }

  // ── 4) Der wichtigste Punkt: nie falscher Text ────────────────────────────
  // Bei schwerem Schaden MUSS „nicht lesbar" herauskommen, niemals ein anderer
  // Text. Ein Fehlschlag kostet ein Kamerabild; eine falsch gelesene Kennung
  // holt den falschen Menschen ins Adressbuch.
  {
    const text = "AG1c:" + "DatenDatenDaten".repeat(8);
    const m = encodeQr(text, "M");
    let recovered = 0;
    let rejected = 0;
    let wrong = 0;
    for (let i = 0; i < 300; i++) {
      const got = decodeQrMatrix(damage(m, 40));
      if (got === text) recovered++;
      else if (got === null) rejected++;
      else wrong++;
    }
    assert(wrong === 0, `4 ${wrong} von 300 schwer beschädigten Codes lieferten FALSCHEN Text`);
    assert(rejected > 0, "4 Der Schaden war zu klein — der Punkt misst nichts");
    console.log(`  ok: 4 300× schwerer Schaden → ${recovered} wiederhergestellt, ${rejected} abgelehnt, 0 falsch`);
  }

  // ── 5) Bild-Erkennung ─────────────────────────────────────────────────────
  {
    const text = "AG1c:AB12CD34";
    const m = encodeQr(text, "M");
    assertReads(render(m, { scale: 4 }), text, "5 sauber");
    assertReads(render(m, { scale: 2 }), text, "5 klein (2 Bildpunkte je Modul)");
    assertReads(render(m, { scale: 3, w: 640, h: 480 }), text, "5 im 640×480-Rahmen");
    assertReads(render(m, { scale: 3, w: 640, h: 480, ox: 40, oy: 20 }), text, "5 nicht mittig");
    console.log("  ok: 5 Bild-Erkennung (sauber, klein, im Rahmen, nicht mittig)");
  }

  // ── 6) Störungen ──────────────────────────────────────────────────────────
  {
    const text = "AG1k:AL-1234-5678";
    const m = encodeQr(text, "M");
    assertReads(render(m, { scale: 4, noise: 45 }), text, "6 Rauschen");
    assertReads(render(m, { scale: 4, dark: 85, light: 190 }), text, "6 schwacher Kontrast");
    assertReads(shade(render(m, { scale: 4, w: 640, h: 480 })), text, "6 ungleiches Licht");
    console.log("  ok: 6 Rauschen, schwacher Kontrast und ungleiches Licht");
  }

  // ── 7) Gedrehte Codes ─────────────────────────────────────────────────────
  {
    const W = 520;
    for (const [name, text] of [["Kontakt", "AG1c:AB12CD34"], ["Gerät", "AG1d:" + "x".repeat(120)]]) {
      const m = encodeQr(text, "M");
      for (const deg of [15, 45, 90, 135]) {
        const S = deg % 90 === 0 ? 420 : 300;
        assertReads(renderWarped(m, rotated(deg, S, W), W), text, `7 ${name} gedreht ${deg}°`);
      }
    }
    console.log("  ok: 7 Gedrehte Codes (15°, 45°, 90°, 135°)");
  }

  // ── 8) Schräg gehaltene Codes ─────────────────────────────────────────────
  // Der Praxis-Fall: das Handy wird selten genau senkrecht vor den Bildschirm
  // gehalten. Version 1 (der Kontakt-Kurzcode!) hat gar keine Ausricht-Marke —
  // dort trägt die Ecken-Suche in qr-detect.ts.
  // Der große Code ist hier kein Beiwerk: erst ab dieser Größe traegt die
  // Form-Pruefung der Ausricht-Marke (looksLikeAlignment). Ohne sie greift die
  // Entzerrung ein zufaelliges Datenmuster ab und der Code bleibt unlesbar.
  {
    const W = 520;
    // Der Winkel, bis zu dem verlangt wird, faellt mit der Code-Groesse: je mehr
    // Module, desto weniger Bildpunkte hat eines, und desto frueher verwischt die
    // schraege Ansicht sie. Hier steht der Bereich, der VERLAESSLICH traegt —
    // darueber klappt es oft auch noch, aber es haengt am Muster des einzelnen
    // Codes, und ein Prueflauf, der von der Nutzlast abhaengt, taugt nichts.
    const codes = [
      ["Kontakt (v1)", "AG1c:AB12CD34", [10, 20, 30]],
      ["Gerät (v8)", "AG1d:" + "x".repeat(120), [10, 20, 30]],
      ["groß (v10)", "AG1d:" + "b".repeat(200), [10, 20]],
    ];
    for (const [name, text, winkel] of codes) {
      const m = encodeQr(text, "M");
      for (const deg of winkel) {
        assertReads(renderWarped(m, tilted(deg, 420, W), W), text, `8 ${name} gekippt ${deg}°`);
      }
    }
    console.log(`  ok: 8 Schräg gehaltene Codes bis 30° (v1/v8) bzw. 20° (v10)`);
  }

  // ── 9) Der Leser rät nicht ────────────────────────────────────────────────
  // Ein invertierter Code (hell/dunkel vertauscht) ist kein gültiger QR-Code.
  // Er MUSS abgelehnt werden — ohne diesen Punkt wäre nicht belegt, dass die
  // Punkte 5–8 überhaupt etwas messen.
  {
    const m = encodeQr("AG1c:AB12CD34", "M");
    const img = render(m, { scale: 4, dark: 255, light: 0 });
    const got = decodeQrFromImage(img.data, img.width, img.height);
    assert(got === null, `9 invertierter Code wurde gelesen: ${JSON.stringify(String(got))}`);

    // Und ein Bild ganz ohne Code liefert auch nichts.
    const leer = render([[false]], { scale: 1, w: 320, h: 240 });
    assert(decodeQrFromImage(leer.data, 320, 240) === null, "9 leeres Bild lieferte einen Text");
    console.log("  ok: 9 Invertierter Code und leeres Bild werden abgelehnt");
  }

  // ── 10) Rechenzeit ────────────────────────────────────────────────────────
  // Die Erkennung läuft im selben Faden wie die Oberfläche, zehnmal je Sekunde.
  // Bleibt ein Bild deutlich unter 100 ms, ruckelt nichts.
  {
    const m = encodeQr("AG1d:" + "x".repeat(120), "M");
    const img = render(m, { scale: 3, w: 640, h: 480 });
    const runs = 20;
    const t0 = performance.now();
    for (let i = 0; i < runs; i++) decodeQrFromImage(img.data, img.width, img.height);
    const perFrame = (performance.now() - t0) / runs;
    assert(perFrame < 60, `10 ${perFrame.toFixed(1)} ms je Bild — zu langsam für zehn Bilder je Sekunde`);
    console.log(`  ok: 10 ${perFrame.toFixed(1)} ms je 640×480-Bild (Grenze 60 ms)`);
  }

  // ── 11) Die Kamera-Schicht (qr-scanner.ts) ────────────────────────────────
  // Die Erkennung ist oben durchgemessen; hier geht es um das Drumherum, das
  // sonst nur am echten Gerät auffiele: Wird das Bild überhaupt abgegriffen?
  // Kommt der Fund beim Aufrufer an? Und vor allem — wird die Kamera beim
  // Aufhören wirklich losgelassen? Eine weiterlaufende Kamera ist das Letzte,
  // was in einer App für Kinder unbemerkt bleiben darf.
  //
  // Dafür wird die Browser-Umgebung nachgestellt (Container, <video>, Canvas,
  // getUserMedia) und ein echtes QR-Bild als Kamerabild untergeschoben.
  {
    const text = "AG1c:AB12CD34";
    const frame = render(encodeQr(text, "M"), { scale: 4, w: 480, h: 480 });

    let stoppedTracks = 0;
    const track = { stop: () => { stoppedTracks++; } };
    const stream = { getTracks: () => [track] };

    const container = { children: [], appendChild(c) { this.children.push(c); c.parent = this; }, replaceChildren() { this.children = []; } };
    const makeVideo = () => ({
      tag: "video", style: {}, attrs: {}, srcObject: null,
      videoWidth: frame.width, videoHeight: frame.height,
      setAttribute(k, v) { this.attrs[k] = v; },
      addEventListener() {}, removeEventListener() {},
      play: async () => {},
      remove() { if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this); },
    });
    const makeCanvas = () => ({
      tag: "canvas", width: 0, height: 0,
      getContext: () => ({ drawImage() {}, getImageData: () => frame }),
    });

    globalThis.document = {
      getElementById: (id) => (id === "test-scan-region" ? container : null),
      createElement: (tag) => (tag === "video" ? makeVideo() : makeCanvas()),
    };
    // `navigator` gibt es in Node schon und ist nur lesbar — die Kamera-Schnitt-
    // stelle wird darum daraufgesetzt statt das Ganze zu ersetzen.
    Object.defineProperty(globalThis.navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: async () => stream,
        enumerateDevices: async () => [{ kind: "videoinput", deviceId: "cam1", label: "Rückkamera" }],
      },
    });

    const { QrCameraScanner, getCameras } = await import("../src/app/lib/qr-scanner.ts");

    const cams = await getCameras();
    assertEq(cams, [{ id: "cam1", label: "Rückkamera" }], "11 Kameras werden aufgezählt");
    assertEq(stoppedTracks, 1, "11 die Probe-Kamera fürs Aufzählen wird sofort wieder losgelassen");

    const scanner = new QrCameraScanner("test-scan-region");
    const found = await new Promise((resolve, reject) => {
      const bail = setTimeout(() => reject(new Error("FAIL 12 der Scanner hat nichts gemeldet")), 5000);
      scanner
        .start({ facingMode: "environment" }, { fps: 50, qrbox: { width: 220, height: 220 } }, (t) => {
          clearTimeout(bail);
          resolve(t);
        })
        .catch(reject);
    });
    assertEq(found, text, "11 der gelesene Text kommt beim Aufrufer an");
    assertEq(container.children.length, 1, "11 das Kamerabild hängt im Container");
    assertEq(container.children[0].attrs["aria-hidden"], "true", "11 das Bild ist reine Anzeige");
    assertEq(container.children[0].attrs["playsinline"], "true", "11 iOS springt nicht ins Vollbild");
    assert(scanner.isScanning, "11 der Scanner läuft");

    await scanner.stop();
    assert(!scanner.isScanning, "11 der Scanner steht");
    assertEq(stoppedTracks, 2, "11 die Kamera wurde wirklich losgelassen");
    assertEq(container.children.length, 0, "11 das Kamerabild ist aus dem Container raus");
    await scanner.stop(); // mehrfaches Aufhören darf nicht stören
    assertEq(stoppedTracks, 2, "11 zweites Aufhören ändert nichts");

    // Fehlender Container → klarer Fehler statt stiller Nichts-Tun.
    let threw = false;
    try {
      await new QrCameraScanner("gibt-es-nicht").start({}, {}, () => {});
    } catch { threw = true; }
    assert(threw, "11 fehlender Scan-Bereich muss einen Fehler geben");

    delete globalThis.document;
    delete globalThis.navigator.mediaDevices;
    console.log("  ok: 11 Kamera-Schicht: Bild abgegriffen, Fund gemeldet, Kamera losgelassen");
  }

  console.log("\nALL PASS");
} catch (e) {
  failed = true;
  console.error("\n" + (e?.message || e));
} finally {
  process.exit(failed ? 1 : 0);
}
