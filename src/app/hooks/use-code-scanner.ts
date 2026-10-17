/**
 * Der EINE Scanner (1349g) — Kamera-Leben und Erkennung an einer Stelle.
 *
 * Vorher hatte jede Scan-Stelle ihren eigenen Aufbau, und sie liefen
 * auseinander, ohne dass es jemandem auffiel. Gemessen an den fünf Stellen vor
 * diesem Umbau:
 *
 *  - **Zwei Fehler-Haltungen.** Gerät und Kind-Verknüpfung scannten bei einem
 *    fremden Code STUMM weiter (`if (!target) return;`). Haus und
 *    Erscheinungsbild hörten auf und meldeten „ungültig". Derselbe Handgriff,
 *    zwei Antworten — und im ersten Fall gar keine (**P14**).
 *  - **Vier Wächter-Muster** gegen den Fall „Ergebnis kommt zurück, nachdem der
 *    Mensch längst weg ist": ein Bool-Ref, ein Ref-auf-null, unbedingtes
 *    Stoppen, und die Generations-Marke. Nur die letzte ist dicht.
 *  - **Drei Vorlauf-Zeiten** (100 ms / 200 ms / keine), Kamera-Prüfung an drei
 *    von vier Stellen, Start-Frist an einer.
 *  - **Eine Stelle räumte die Kamera beim Verlassen nicht ab** (`FamilyTab`) —
 *    ein Kamera-Leck beim Reiter-Wechsel.
 *
 * Das ist jetzt eine Bauform. Was eine Stelle mit dem Ergebnis TUT, bleibt ihre
 * Sache — **erkennen ist nicht handeln**.
 *
 * ## Die Regel, die überall gilt
 *
 * Der Scanner **schweigt nie über einen Code, den er erkennt.** Passt der Code
 * zu dem, wofür diese Stelle da ist (`expect`), geht er direkt an `onMatch` —
 * dort ist der Zusammenhang bekannt, und Nachfragen wäre Umstand ohne Gewinn.
 * Alles andere landet in `other`: erkannt, benannt, nicht ausgeführt.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { QrCameraScanner, getCameras } from "@/app/lib/qr-scanner";
import { classifyScanAsync, type ScanResult, type ScanKind } from "@/app/lib/scan-classify";
import { decodeBarcodeFrame, type BarcodeRead } from "@/app/lib/barcode-decode";

/** Wie lange wir auf die Kamera-Liste bzw. auf den Start warten. */
const CAMERA_LIST_TIMEOUT_MS = 5000;
const CAMERA_START_TIMEOUT_MS = 8000;
/**
 * Vorlauf, damit der Scan-Bereich im DOM steht, bevor die Kamera ihn sucht.
 * Vorher standen hier 100 ms, 200 ms und gar nichts nebeneinander — ohne dass
 * jemand einen Unterschied gemessen hätte. Eine Zahl für alle.
 */
const DOM_SETTLE_MS = 120;

export interface CodeScannerOptions {
  /** Die DOM-Kennung des Bereichs, in den das Kamerabild kommt. */
  regionId: string;
  /**
   * Der Typ, für den DIESE Stelle da ist. Passt der Scan dazu, geht er sofort
   * an {@link onMatch}. `undefined` heißt „hier ist jeder Typ willkommen" — so
   * arbeitet der zentrale QR-Schirm.
   */
  expect?: ScanKind;
  /** Wird mit dem erwarteten Ergebnis gerufen. Der Scanner ist dann gestoppt. */
  onMatch: (result: ScanResult) => void;
  /** Text, wenn keine Kamera da ist (oder der Start scheitert). */
  noCameraText: string;
  /**
   * `barcode` (597bf): die Kamera liest Strichcodes einer Kundenkarte statt
   * QR-Codes; ein Treffer kommt als `{ type: "barcode" }` direkt an
   * {@link onMatch} — ein Strichcode ist nie ein Aregoland-Code.
   */
  reads?: "code" | "barcode";
}

export interface CodeScannerState {
  /** Läuft die Kamera gerade? */
  scanning: boolean;
  /** Kamera-Fehler (keine Kamera, kein Zugriff) — oder leer. */
  cameraError: string;
  /**
   * Ein erkannter Code, der NICHT zu dieser Stelle gehört. Nicht ausgeführt,
   * nur benannt — der Aufrufer zeigt ihn an und bietet den Weg dorthin.
   */
  other: ScanResult | null;
  start: () => void;
  stop: () => void;
  /** Kamera-Fehler und fremden Code wegräumen und neu starten. */
  restart: () => void;
}

export function useCodeScanner({ regionId, expect, onMatch, noCameraText, reads = "code" }: CodeScannerOptions): CodeScannerState {
  const scannerRef = useRef<{ stop: () => Promise<void>; clear: () => void } | null>(null);
  /**
   * Generations-Marke (582e) — das einzige Muster, das gegen den Wettlauf
   * dicht ist: die Erkennung ist asynchron (Krypto beim Geräte-Code, Server
   * beim Kontakt-Kurzcode). Wird währenddessen gestoppt, darf das verspätete
   * Ergebnis nicht mehr wirken. Jeder Start und jeder Stopp erhöht die Marke.
   */
  const genRef = useRef(0);
  const [scanning, setScanning] = useState(false);
  const [cameraError, setCameraError] = useState("");
  const [other, setOther] = useState<ScanResult | null>(null);

  // Die Rückrufe in einem Ref halten: sonst hinge `start` an ihrer Identität und
  // ein neu erzeugter Handler im Aufrufer risse die laufende Kamera ab.
  const onMatchRef = useRef(onMatch);
  onMatchRef.current = onMatch;
  const expectRef = useRef(expect);
  expectRef.current = expect;

  const stop = useCallback(() => {
    genRef.current++; // hängende Erkennung verwerfen
    const scanner = scannerRef.current;
    scannerRef.current = null;
    setScanning(false);
    if (scanner) {
      scanner.stop().then(() => scanner.clear()).catch(() => {});
    }
  }, []);

  const start = useCallback(() => {
    if (scannerRef.current) return; // läuft schon
    const gen = ++genRef.current;
    setCameraError("");
    setOther(null);
    // SOFORT auf „läuft" stellen, nicht erst wenn die Kamera steht: drei der
    // fünf Stellen rendern den Scan-Bereich nur, WENN dieses Feld wahr ist.
    // Käme es später, suchte die Kamera einen Bereich, den es noch gar nicht
    // gibt, und `QrCameraScanner` wirft „Scan-Bereich nicht gefunden". Der
    // Vorlauf unten gibt der Oberfläche genau dafür die Zeit.
    setScanning(true);
    setTimeout(() => {
      if (genRef.current !== gen) return; // inzwischen gestoppt (stop() hat das Feld schon zurückgesetzt)
      void (async () => {
        try {
          const cameras = await Promise.race([
            getCameras(),
            new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), CAMERA_LIST_TIMEOUT_MS)),
          ]);
          if (genRef.current !== gen) return;
          if (!cameras || cameras.length === 0) { setCameraError(noCameraText); setScanning(false); return; }

          if (reads === "barcode") {
            const scanner = new QrCameraScanner<BarcodeRead>(regionId, decodeBarcodeFrame);
            scannerRef.current = scanner;
            await Promise.race([
              scanner.start(
                { facingMode: "environment" },
                { fps: 10 },
                (read) => {
                  scanner.stop().then(() => scanner.clear()).catch(() => {});
                  scannerRef.current = null;
                  setScanning(false);
                  if (genRef.current !== gen) return;
                  onMatchRef.current({ type: "barcode", read });
                },
                () => {},
              ),
              new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), CAMERA_START_TIMEOUT_MS)),
            ]);
            if (genRef.current !== gen) stop();
            return;
          }
          const scanner = new QrCameraScanner(regionId);
          scannerRef.current = scanner;
          await Promise.race([
            scanner.start(
              { facingMode: "environment" },
              { fps: 10 },
              (decoded) => {
                // Erst anhalten, dann denken: ein zweiter Treffer während der
                // Erkennung wäre ein zweiter Ablauf auf demselben Schirm.
                scanner.stop().then(() => scanner.clear()).catch(() => {});
                scannerRef.current = null;
                setScanning(false);
                void classifyScanAsync(decoded).then((result) => {
                  if (genRef.current !== gen) return; // Mensch ist weg
                  if (!expectRef.current || result.type === expectRef.current) {
                    onMatchRef.current(result);
                  } else {
                    // Erkannt, benannt, NICHT ausgeführt. Genau hier war früher
                    // das Schweigen (**P14**).
                    setOther(result);
                  }
                });
              },
              // Der Fehler-Rückruf feuert bei JEDEM erfolglosen Bild, also ~10×
              // je Sekunde — als Fehlerkanal ist er unbrauchbar und bleibt leer.
              () => {},
            ),
            new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), CAMERA_START_TIMEOUT_MS)),
          ]);
          if (genRef.current !== gen) { stop(); return; }
        } catch {
          const scanner = scannerRef.current;
          scannerRef.current = null;
          if (scanner) scanner.stop().then(() => scanner.clear()).catch(() => {});
          if (genRef.current === gen) { setCameraError(noCameraText); setScanning(false); }
        }
      })();
    }, DOM_SETTLE_MS);
  }, [regionId, noCameraText, reads, stop]);

  const restart = useCallback(() => {
    setOther(null);
    setCameraError("");
    start();
  }, [start]);

  // Beim Verlassen IMMER abräumen. Eine Stelle hatte das nicht, und dort lief
  // die Kamera nach einem Reiter-Wechsel weiter.
  useEffect(() => stop, [stop]);

  return { scanning, cameraError, other, start, stop, restart };
}
