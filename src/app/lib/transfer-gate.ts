/**
 * transfer-gate.ts — die gemeinsame Übertragungs-Schleuse (Aufgabe 894).
 *
 * WARUM: Bis hierher stückelte jeder Bereich für sich — die Wolke
 * (`cloud-transfer-engine.ts`), der Chat und die Kreis-Anhänge (`p2p-manager.ts`),
 * die Sicherung (`cloud-backup-transfer.ts`), das Nest
 * (`nest/nest-byte-transport.ts`). Niemand wusste vom anderen. Ein Sicherungs-Lauf
 * konnte die ganze Leitung belegen, während ein Foto im Chat dahinter wartete,
 * und ein Tempo-Deckel ließ sich nur pro Bereich einzeln setzen.
 *
 * Diese Schleuse ist die EINE Stelle, durch die alle Bytes gehen. Sie kann zwei
 * Dinge, mehr nicht:
 *
 *   1. VORRANG — wer zuerst darf. Jede Art hat eine Vorrang-Klasse
 *      ({@link TransferPriority}); vor jedem Stück weicht die niedrigere Klasse
 *      zurück, solange eine höhere überhaupt etwas zu tun hat. Ein Foto im Chat
 *      überholt damit eine LAUFENDE Sicherung, ohne sie abzubrechen — die
 *      Sicherung macht danach an derselben Stelle weiter.
 *   2. TEMPO — „nie schneller als X". Ein Token-Bucket je Richtung
 *      (`transfer-throttle.ts`, Eigenbau, wird hier nur wiederverwendet), gespeist
 *      aus EINER Einstellung für die ganze App.
 *
 * KEINE GRÖSSEN-GRENZEN. Die sind mit 870/879 gefallen und kommen hier nicht
 * zurück: die Schleuse verlangsamt und ordnet, sie lehnt nichts ab.
 *
 * KEIN SERVER: Reihenfolge und Tempo entscheidet allein das Gerät. Es reist
 * nichts über die Leitung, was einem Server verriete, was gerade übertragen wird.
 *
 * VERHUNGERN AUSGESCHLOSSEN: Wer zurückweicht, kommt trotzdem voran. Wartet ein
 * Stück länger als {@link STARVATION_MS}, darf es durch, auch wenn oben noch
 * gearbeitet wird. Sonst käme eine Sicherung an einem gesprächigen Tag nie zum
 * Ende — und ein Transfer, der ewig offen steht, hält seinen Wiederaufnahme-Stand
 * mit offen.
 */

import { createTokenBucket, type TokenBucket } from '@/app/lib/transfer-throttle';
import { writeLocal, readLocal, dropLocal, localKey } from "@/app/lib/local-store";

// ── Arten und Klassen ───────────────────────────────────────────────────────────

/**
 * Woher die Übertragung kommt. Die vier ersten sind Kacheln (gleiche Kennung wie
 * `DashboardTileId`), damit die Einstellung in Schritt C wirklich „pro Kachel"
 * ist; „sicherung" und „nest" haben keine eigene Kachel und stehen für sich.
 */
export type TransferKind = 'menschen' | 'community' | 'kreis' | 'cloud' | 'sicherung' | 'nest';

export const TRANSFER_KINDS: readonly TransferKind[] = [
  'menschen',
  'community',
  'kreis',
  'cloud',
  'sicherung',
  'nest',
];

/** Vorrang-Klasse. Drei Stufen, mehr braucht niemand zu unterscheiden. */
export type TransferPriority = 'sofort' | 'normal' | 'hintergrund';

export const TRANSFER_PRIORITIES: readonly TransferPriority[] = ['sofort', 'normal', 'hintergrund'];

/** Kleiner = wichtiger. */
const RANK: Record<TransferPriority, number> = { sofort: 0, normal: 1, hintergrund: 2 };

/**
 * Voreinstellung nach Art: was der Mensch gerade sieht, geht vor; was von selbst
 * im Hintergrund läuft, weicht zurück.
 *
 *  • Chat (Menschen) und Haus-Chat sind Unterhaltung — ein Foto soll SOFORT da
 *    sein, sonst wartet ein Mensch auf ein Bild, das längst gesendet ist.
 *  • Kreis-Anhänge hängen an Pinnwand-Einträgen und Belegen: gewollt, aber
 *    niemand steht daneben und wartet → Mitte.
 *  • Wolke, Sicherung und Nest laufen von selbst und dürfen gern die ganze Nacht
 *    brauchen → hinten.
 */
export const DEFAULT_PRIORITY: Record<TransferKind, TransferPriority> = {
  menschen: 'sofort',
  community: 'sofort',
  kreis: 'normal',
  cloud: 'hintergrund',
  sicherung: 'hintergrund',
  nest: 'hintergrund',
};

/** Senden oder Empfangen — beide Richtungen haben ihren eigenen Tempo-Topf. */
export type TransferDirection = 'send' | 'receive';

/** So lange weicht ein Stück höchstens zurück, bevor es trotzdem durchdarf. */
export const STARVATION_MS = 10_000;

// ── Einstellungen (rein lokal, pro Gerät) ───────────────────────────────────────

const PRIORITY_KEY = localKey("aregoland_transfer_priority", {
  stays: "device",
  why: "Der Vorrang der Transfer-Arten ist bewusst je Gerät.",
});
const RATE_KEY = localKey("aregoland_transfer_rate", {
  stays: "device",
  why: "Das Tempo-Limit hängt an der Leitung dieses Geräts.",
});

/** Feuert, wenn Vorrang oder Tempo verstellt wurden (auch geräte-intern). */
export const TRANSFER_SETTINGS_EVENT = 'aregoland-transfer-settings-changed';

function isKind(value: unknown): value is TransferKind {
  return typeof value === 'string' && (TRANSFER_KINDS as readonly string[]).includes(value);
}

function isPriority(value: unknown): value is TransferPriority {
  return typeof value === 'string' && (TRANSFER_PRIORITIES as readonly string[]).includes(value);
}

/**
 * Nur die vom Nutzer verstellten Arten stehen im Speicher — was fehlt, gilt als
 * Vorgabe. Feld für Feld geprüft: ein unbekannter Wert aus einer älteren oder
 * angefassten Ablage darf keine Klasse erfinden, die es nicht gibt.
 */
function readOverrides(): Partial<Record<TransferKind, TransferPriority>> {
  const out: Partial<Record<TransferKind, TransferPriority>> = {};
  try {
    // 2941f: durch die Tür (`readLocal`) — ein Stand, den der Speicher
    // abgelehnt und das Nachhol-Brett aufgefangen hat, IST die Wahl. Vorher las
    // diese Stelle am Brett vorbei: die Karte sprang zurück, und der Wächter
    // arbeitete mit dem alten Wert, obwohl der neue später doch noch landete.
    const raw = readLocal(PRIORITY_KEY);
    if (!raw) return out;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return out;
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (isKind(key) && isPriority(value)) out[key] = value;
    }
  } catch {
    /* kaputte oder fehlende Ablage → alles auf Vorgabe */
  }
  return out;
}

/** Vorrang einer Art — die Einstellung des Nutzers, sonst die Vorgabe. */
export function getTransferPriority(kind: TransferKind): TransferPriority {
  return readOverrides()[kind] ?? DEFAULT_PRIORITY[kind];
}

/** Alle Arten auf einen Blick (für die Einstellungs-Seite). */
export function getTransferPriorities(): Record<TransferKind, TransferPriority> {
  const overrides = readOverrides();
  const out = {} as Record<TransferKind, TransferPriority>;
  for (const kind of TRANSFER_KINDS) out[kind] = overrides[kind] ?? DEFAULT_PRIORITY[kind];
  return out;
}

/** `null` setzt die Art auf ihre Vorgabe zurück. */
export function setTransferPriority(kind: TransferKind, priority: TransferPriority | null): void {
  const overrides = readOverrides();
  if (priority === null || priority === DEFAULT_PRIORITY[kind]) delete overrides[kind];
  else overrides[kind] = priority;
  try {
    if (Object.keys(overrides).length === 0) dropLocal(PRIORITY_KEY);
    else writeLocal(PRIORITY_KEY, JSON.stringify(overrides));
  } catch {
    /* Speicher gesperrt — `writeLocal` wirft nicht; hier landet nur ein Fehler beim Wegnehmen */
  }
  announceSettingsChange();
}

/**
 * Tempo-Deckel in Bytes je Sekunde, `null` = unbegrenzt (Vorgabe). Gilt JE
 * RICHTUNG: Senden und Empfangen zählen getrennt, wie bei den Wolke-Deckeln.
 */
export function getTransferRateLimit(): number | null {
  try {
    const raw = readLocal(RATE_KEY); // 2941f: durch die Tür, siehe `readOverrides`
    if (!raw) return null;
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : null;
  } catch {
    return null;
  }
}

export function setTransferRateLimit(bytesPerSec: number | null): void {
  try {
    if (bytesPerSec && Number.isFinite(bytesPerSec) && bytesPerSec > 0) {
      writeLocal(RATE_KEY, String(Math.floor(bytesPerSec)));
    } else {
      dropLocal(RATE_KEY);
    }
  } catch {
    /* Speicher gesperrt — wie oben */
  }
  announceSettingsChange();
}

function announceSettingsChange(): void {
  appGate().refreshSettings();
  try {
    window.dispatchEvent(new Event(TRANSFER_SETTINGS_EVENT));
  } catch {
    /* kein Fenster (Test/SSR) */
  }
}

/** Ruft `cb`, wenn Vorrang oder Tempo verstellt wurden. */
export function subscribeTransferSettings(cb: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener(TRANSFER_SETTINGS_EVENT, cb);
  // Ein zweites Fenster/Tab derselben App verstellt dieselbe Ablage.
  const onStorage = (e: StorageEvent) => {
    if (e.key === PRIORITY_KEY || e.key === RATE_KEY) {
      appGate().refreshSettings();
      cb();
    }
  };
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(TRANSFER_SETTINGS_EVENT, cb);
    window.removeEventListener('storage', onStorage);
  };
}

// ── Die Schleuse ────────────────────────────────────────────────────────────────

/** Ein Durchlauf durch die Schleuse — gehört genau einer Übertragung. */
export interface TransferPass {
  /**
   * Vor jedem Stück aufrufen: wartet, bis dieses Stück an der Reihe ist
   * (Vorrang) und das Tempo es zulässt. `bytes` ist die Größe des Stücks.
   */
  bytes(byteCount: number): Promise<void>;
  /** Platz freigeben — IMMER, auch wenn die Übertragung scheitert. */
  done(): void;
}

export interface TransferGate {
  enter(kind: TransferKind, direction: TransferDirection): TransferPass;
  /** Liest Vorrang und Tempo neu aus der Ablage. */
  refreshSettings(): void;
  /** Wie viele Übertragungen je Klasse gerade laufen (für Tests/Diagnose). */
  activeCount(priority: TransferPriority): number;
}

export interface TransferGateOptions {
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** Vorrang je Art (Default: aus der Ablage). */
  priorityOf?: (kind: TransferKind) => TransferPriority;
  /** Tempo-Deckel je Richtung in Bytes/Sekunde (Default: aus der Ablage). */
  rateLimit?: () => number | null;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Baut eine eigenständige Schleuse. Die App nutzt die eine gemeinsame
 * ({@link enterTransferGate}); der eigene Bau ist für Tests da, die Uhr und
 * Schlaf selbst stellen wollen.
 */
export function createTransferGate(options: TransferGateOptions = {}): TransferGate {
  const now = options.now ?? (() => Date.now());
  const sleep = options.sleep ?? defaultSleep;
  const priorityOf = options.priorityOf ?? getTransferPriority;
  const rateLimit = options.rateLimit ?? getTransferRateLimit;

  // Wie viele Übertragungen je Rang gerade etwas zu tun haben.
  const active = [0, 0, 0];
  // Wer gerade zurückgewichen ist und geweckt werden will, sobald oben Ruhe ist.
  let waiters: Array<() => void> = [];

  const buckets: Record<TransferDirection, TokenBucket> = {
    send: createTokenBucket(rateLimit() ?? 0, { now, sleep }),
    receive: createTokenBucket(rateLimit() ?? 0, { now, sleep }),
  };

  function wakeWaiters(): void {
    if (waiters.length === 0) return;
    const list = waiters;
    waiters = [];
    for (const wake of list) wake();
  }

  /** Hat eine WICHTIGERE Klasse gerade etwas zu tun? */
  function higherBusy(rank: number): boolean {
    for (let r = 0; r < rank; r++) if (active[r] > 0) return true;
    return false;
  }

  return {
    activeCount(priority) {
      return active[RANK[priority]];
    },

    refreshSettings() {
      const rate = rateLimit() ?? 0;
      buckets.send.setRate(rate);
      buckets.receive.setRate(rate);
    },

    enter(kind, direction) {
      // Die Klasse wird EINMAL beim Eintritt festgehalten. Verstellt der Nutzer
      // sie mitten in einer großen Datei, gilt sie ab der nächsten — sonst
      // rutschte ein laufender Transfer im Rang, und die Wartelogik zählte
      // Ränge, die sie beim Eintritt anders gebucht hat.
      const rank = RANK[priorityOf(kind)];
      active[rank]++;
      let finished = false;

      return {
        async bytes(byteCount: number) {
          if (finished) return;

          // 1. Vorrang: zurückweichen, solange oben gearbeitet wird — aber nie
          //    länger als STARVATION_MS am Stück.
          if (rank > 0 && higherBusy(rank)) {
            const until = now() + STARVATION_MS;
            while (higherBusy(rank)) {
              const rest = until - now();
              if (rest <= 0) break;
              // Geweckt wird, sobald oben etwas fertig ist; der Schlaf ist nur
              // das Netz darunter (die Weck-Zusage kann ausbleiben, wenn oben
              // gerade selbst wartet).
              let wake!: () => void;
              const woken = new Promise<void>((resolve) => {
                wake = resolve;
              });
              waiters.push(wake);
              await Promise.race([woken, sleep(Math.min(rest, 250))]);
              // Hat der Schlaf gewonnen, hängt die Zusage noch in der Liste —
              // ohne dieses Aufräumen wüchse sie mit jeder Runde weiter.
              const stale = waiters.indexOf(wake);
              if (stale !== -1) waiters.splice(stale, 1);
            }
          }

          // 2. Tempo: erst danach Tokens ziehen. Andersherum hinge ein
          //    zurückgewichenes Stück mit vollen Händen in der Warteschlange.
          await buckets[direction].take(Math.max(0, byteCount));
        },

        done() {
          if (finished) return;
          finished = true;
          active[rank]--;
          // Unten wartet vielleicht jemand auf genau diesen Platz.
          if (active[rank] === 0) wakeWaiters();
        },
      };
    },
  };
}

let gate: TransferGate | null = null;

/** Die eine Schleuse der App. */
function appGate(): TransferGate {
  if (!gate) gate = createTransferGate();
  return gate;
}

/**
 * Eintritt in die gemeinsame Schleuse. Der Aufrufer ruft vor jedem Stück
 * `bytes(n)` und am Ende IMMER `done()` — auch im Fehlerfall.
 */
export function enterTransferGate(kind: TransferKind, direction: TransferDirection): TransferPass {
  return appGate().enter(kind, direction);
}

/**
 * Bequemer Rahmen um {@link enterTransferGate}: gibt den Platz auch dann frei,
 * wenn die Übertragung mit einem Fehler endet oder abgebrochen wird.
 */
export async function throughTransferGate<T>(
  kind: TransferKind,
  direction: TransferDirection,
  run: (pass: TransferPass) => Promise<T>,
): Promise<T> {
  const pass = enterTransferGate(kind, direction);
  try {
    return await run(pass);
  } finally {
    pass.done();
  }
}
