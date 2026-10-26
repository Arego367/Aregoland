/**
 * Anruf-Toene — Klingelton (eingehend) + Rufton (Anrufer).
 *
 * EINGEHEND (440f): In der nativen Android-Huelle wird der ECHTE Standard-
 * Klingelton des Geraets abgespielt — exakt derselbe Ton wie die System-Anruf-
 * Benachrichtigung im Hintergrund (siehe IncomingCallNotifier / RingtonePlayer).
 * Im Vordergrund zeigt die App ihr eigenes Banner OHNE System-Benachrichtigung,
 * darum holt sie den Standard-Klingelton ueber die native Bruecke. So klingt es
 * immer wie das gewohnte Handy — kein synthetisierter Eigenbau-Ton, der wie ein
 * Warnton (NINA-Katastrophenwarnung) wirkte.
 *
 * Ohne native Huelle (Browser/Desktop) gibt es keinen Geraete-Klingelton —
 * dort faellt der EINGEHEND-Ton auf die Web-Audio-Synthese zurueck. Der RUFTON
 * (Anrufer hoert „es klingelt beim anderen") ist KEIN Geraete-Ton, sondern der
 * klassische, leise 440/480-Hz-Wechselton und bleibt immer synthetisiert.
 *
 * Synthese-Prinzip (440d): Der Ton TRILLERT schnell zwischen zwei Frequenzen
 * ("Ring-Ring") statt zwei dissonante Frequenzen gleichzeitig als Dauerton zu
 * halten — Letzteres erzeugt ein rauhes Schweben, das wie ein Alarmton klingt.
 *
 * EAA: Der Ton ist NUR die Hoer-Variante. Visuelles Pulsieren + Vibration
 * laufen in der UI unabhaengig weiter (siehe IncomingCallBanner / CallOverlay).
 * Daher wird der Ton bei nicht verfuegbarem/gesperrtem AudioContext einfach
 * still uebersprungen — die Alternativen tragen das Signal.
 */

import { isNativeShell, nativeStartRingtone, nativeStopRingtone } from '@/app/lib/native/bridge';
import { isAppleDesktopShell } from '@/app/lib/native/apple-desktop';

export type CallToneKind = 'incoming' | 'ringback';

interface ToneSpec {
  /**
   * Triller-Frequenzen (Hz): der Ton wechselt schnell zwischen beiden — der
   * klassische „Telefon klingelt"-Klang, kein dissonanter Dauerton.
   */
  warble: [number, number];
  /** Wie schnell zwischen den beiden Frequenzen gewechselt wird (ms je Schritt). */
  warbleStepMs: number;
  /** Anzahl kurzer Klingel-Stoesse pro Zyklus („Ring-Ring" = 2). */
  bursts: number;
  /** Dauer eines einzelnen Klingel-Stosses (ms). */
  burstMs: number;
  /** Stille zwischen den Stoessen innerhalb eines Zyklus (ms). */
  burstGapMs: number;
  /** Stille nach dem Zyklus, bevor erneut geklingelt wird (ms). */
  cycleGapMs: number;
  /** Spitzen-Lautstaerke 0..1. */
  volume: number;
}

const SPECS: Record<CallToneKind, ToneSpec> = {
  // Eingehend: freundliches Doppel-Klingeln mit weichem Triller — klar als
  // Telefon erkennbar, kein Alarm-/Warnton.
  incoming: {
    warble: [480, 404],
    warbleStepMs: 55,
    bursts: 2,
    burstMs: 380,
    burstGapMs: 200,
    cycleGapMs: 2200,
    volume: 0.16,
  },
  // Rufton (Anrufer): ruhiger, langsamer Triller (klassische 440/480 Hz), lange
  // Pause — signalisiert dezent „es klingelt beim anderen".
  ringback: {
    warble: [440, 480],
    warbleStepMs: 120,
    bursts: 1,
    burstMs: 1000,
    burstGapMs: 0,
    cycleGapMs: 3000,
    volume: 0.10,
  },
};

export class CallTone {
  private ctx: AudioContext | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private active = false;
  /** True wenn statt der Web-Audio-Synthese der native Geraete-Klingelton laeuft. */
  private nativeRingtone = false;

  /** Klingeln starten. Mehrfaches start() ist ein No-Op. */
  start(kind: CallToneKind): void {
    if (this.active || typeof window === 'undefined') return;

    // 440f: Eingehender Anruf im Vordergrund klingt mit dem ECHTEN Standard-
    // Klingelton des Geraets (native Huelle) — gleicher Ton wie die System-
    // Anruf-Benachrichtigung im Hintergrund. Nur eingehend: der Rufton bleibt
    // der klassische synthetisierte Wechselton (kein Geraete-Klingelton).
    if (kind === 'incoming' && nativeStartRingtone()) {
      this.active = true;
      this.nativeRingtone = true;
      return;
    }

    // 3899: the Apple shell on the Mac cannot start a WebAudio output — each
    // try held the page 10 s and was never heard (`apple-desktop.ts`). The
    // tone is skipped there like a locked AudioContext; the UI carries the signal.
    if (isAppleDesktopShell(window, isNativeShell())) return;

    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    try {
      this.ctx = new Ctor();
    } catch {
      return;
    }
    this.active = true;
    // Falls der Kontext ohne Nutzer-Geste suspendiert ist: best-effort entsperren.
    this.ctx.resume?.().catch(() => {});

    const spec = SPECS[kind];
    // Laenge eines kompletten Zyklus: alle Stoesse + Pausen dazwischen + Schluss-Stille.
    const cycleMs =
      spec.bursts * spec.burstMs +
      Math.max(0, spec.bursts - 1) * spec.burstGapMs +
      spec.cycleGapMs;
    const loop = () => {
      if (!this.active || !this.ctx) return;
      this.playCycle(spec);
      this.timer = setTimeout(loop, cycleMs);
    };
    loop();
  }

  /** Einen kompletten Klingel-Zyklus („Ring-Ring") ab jetzt planen. */
  private playCycle(spec: ToneSpec): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    const burstDur = spec.burstMs / 1000;
    const step = spec.burstGapMs / 1000;
    let offset = 0;
    for (let i = 0; i < spec.bursts; i++) {
      this.scheduleBurst(spec, now + offset, burstDur);
      offset += burstDur + step;
    }
  }

  /** Einen einzelnen Klingel-Stoss mit Triller + weicher Huellkurve planen. */
  private scheduleBurst(spec: ToneSpec, start: number, dur: number): void {
    const ctx = this.ctx;
    if (!ctx) return;

    // Weiche Huellkurve gegen Knack-Geraeusche an Anfang/Ende.
    const gain = ctx.createGain();
    gain.connect(ctx.destination);
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(spec.volume, start + 0.04);
    gain.gain.setValueAtTime(spec.volume, start + dur - 0.06);
    gain.gain.linearRampToValueAtTime(0, start + dur);

    // Ein Oszillator, dessen Frequenz im Triller-Takt zwischen beiden Werten
    // springt — der charakteristische Telefon-Klang.
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    const [a, b] = spec.warble;
    const stepSec = spec.warbleStepMs / 1000;
    let t = start;
    let useA = true;
    while (t < start + dur) {
      osc.frequency.setValueAtTime(useA ? a : b, t);
      useA = !useA;
      t += stepSec;
    }
    osc.connect(gain);
    osc.start(start);
    osc.stop(start + dur);
  }

  /** Klingeln stoppen und Ressourcen freigeben. */
  stop(): void {
    this.active = false;
    if (this.nativeRingtone) {
      nativeStopRingtone();
      this.nativeRingtone = false;
    }
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.ctx) {
      const ctx = this.ctx;
      this.ctx = null;
      ctx.close().catch(() => {});
    }
  }
}
