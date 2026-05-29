/**
 * Anruf-Toene — synthetisierter Klingelton (eingehend) + Rufton (Anrufer).
 *
 * Web-Audio-Synthese statt Audio-Datei: kein Asset noetig, beliebig loop-faehig,
 * lautstaerke-/musterbar pro Seite. Eigenbau-Default fuer Code-Schichten —
 * das Klingel-Muster selbst ist kein Standard-Format, sondern reiner Ton.
 *
 * EAA: Der Ton ist NUR die Hoer-Variante. Visuelles Pulsieren + Vibration
 * laufen in der UI unabhaengig weiter (siehe IncomingCallBanner / CallOverlay).
 * Daher wird der Ton bei nicht verfuegbarem/gesperrtem AudioContext einfach
 * still uebersprungen — die Alternativen tragen das Signal.
 */

export type CallToneKind = 'incoming' | 'ringback';

interface ToneSpec {
  freqs: number[];   // gleichzeitig klingende Frequenzen (Hz)
  ringMs: number;    // Dauer eines Klingel-Stosses
  gapMs: number;     // Stille zwischen den Stoessen
  volume: number;    // Spitzen-Lautstaerke 0..1
}

const SPECS: Record<CallToneKind, ToneSpec> = {
  // Eingehend: auffaelliger, hellerer Doppelton mit kurzer Pause.
  incoming: { freqs: [660, 550], ringMs: 1000, gapMs: 800, volume: 0.18 },
  // Rufton (Anrufer): ruhiger klassischer Doppelton (440 + 480 Hz), lange Pause.
  ringback: { freqs: [440, 480], ringMs: 1000, gapMs: 3000, volume: 0.10 },
};

export class CallTone {
  private ctx: AudioContext | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private active = false;

  /** Klingeln starten. Mehrfaches start() ist ein No-Op. */
  start(kind: CallToneKind): void {
    if (this.active || typeof window === 'undefined') return;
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
    const loop = () => {
      if (!this.active || !this.ctx) return;
      this.playBurst(spec);
      this.timer = setTimeout(loop, spec.ringMs + spec.gapMs);
    };
    loop();
  }

  private playBurst(spec: ToneSpec): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    const dur = spec.ringMs / 1000;

    // Weiche Huellkurve gegen Knack-Geraeusche an Anfang/Ende.
    const gain = ctx.createGain();
    gain.connect(ctx.destination);
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(spec.volume, now + 0.04);
    gain.gain.setValueAtTime(spec.volume, now + dur - 0.06);
    gain.gain.linearRampToValueAtTime(0, now + dur);

    for (const f of spec.freqs) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = f;
      osc.connect(gain);
      osc.start(now);
      osc.stop(now + dur);
    }
  }

  /** Klingeln stoppen und Ressourcen freigeben. */
  stop(): void {
    this.active = false;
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
