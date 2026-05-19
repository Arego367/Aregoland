/**
 * Aregoland — Abo-System (Pay-as-you-go)
 *
 * 1 € lädt das Konto für 30 Tage auf. Kein klassisches Abo mit Laufzeit,
 * keine Staffel-Pläne. Ein einziger Regler `autoRenew` entscheidet, ob die
 * nächste Aufladung am Stichtag automatisch gebucht wird.
 *
 * Status-Maschine (Client-Sicht):
 *   trial          — 7-Tage-Erstnutzung nach Registrierung
 *   active         — paidUntil liegt in der Zukunft
 *   grace          — paidUntil abgelaufen, Karenz 7 Tage (Server-Hoheit, Sub b)
 *   suspended      — nach Karenz, Funktionen gesperrt (Server-Hoheit, Sub b)
 *   deleted_pending — vor Hard-Delete nach +30 Tagen (Server-Hoheit, Sub b)
 */

import {
  PAY_TRIAL_DAYS,
  PAY_TOP_UP_PRICE,
  extendPaidUntil,
  formatDateDE,
  type PayStatus,
} from "@/app/lib/pay-status";

export { formatDateDE };

// SubStatus war historisch identisch zur generischen PayStatus — alias halten,
// damit alle bisherigen Importer stabil bleiben.
export type SubStatus = PayStatus;

export interface Subscription {
  createdAt: string;
  trialEnd: string;
  paidUntil: string | null;
  status: SubStatus;
  autoRenew: boolean;
}

const STORAGE_KEY = "aregoland_subscription";
const TRIAL_DAYS = PAY_TRIAL_DAYS;
const TOP_UP_PRICE = PAY_TOP_UP_PRICE;

export { TOP_UP_PRICE };

/** Erstellt ein neues Trial-Abo (wird bei Registrierung aufgerufen). */
export function initSubscription(): Subscription {
  const now = new Date();
  const trialEnd = new Date(now);
  trialEnd.setDate(trialEnd.getDate() + TRIAL_DAYS);

  const sub: Subscription = {
    createdAt: now.toISOString(),
    trialEnd: trialEnd.toISOString(),
    paidUntil: null,
    status: "trial",
    autoRenew: true,
  };

  localStorage.setItem(STORAGE_KEY, JSON.stringify(sub));
  return sub;
}

/** Laedt das Abo aus localStorage. Migriert Alt-Felder (planType/expiresAt) transparent. */
export function loadSubscription(): Subscription | null {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const migrated = migrateLegacy(parsed);
    if (migrated && JSON.stringify(parsed) !== JSON.stringify(migrated)) {
      saveSubscription(migrated);
    }
    return migrated;
  } catch {
    return null;
  }
}

/** Speichert das Abo in localStorage. */
export function saveSubscription(sub: Subscription): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(sub));
}

/** Alt-Schema (planType/expiresAt) auf neues Schema (paidUntil) heben. */
function migrateLegacy(raw: Record<string, unknown>): Subscription | null {
  if (typeof raw.createdAt !== "string" || typeof raw.trialEnd !== "string") return null;

  const paidUntil = typeof raw.paidUntil === "string"
    ? raw.paidUntil
    : (typeof raw.expiresAt === "string" ? raw.expiresAt : null);

  // Alt-Status "expired" → "grace" (Server-Maintenance entscheidet später)
  const rawStatus = raw.status;
  const status: SubStatus = rawStatus === "trial" || rawStatus === "active"
    || rawStatus === "grace" || rawStatus === "suspended" || rawStatus === "deleted_pending"
    ? rawStatus
    : (rawStatus === "expired" ? "grace" : "trial");

  return {
    createdAt: raw.createdAt,
    trialEnd: raw.trialEnd,
    paidUntil,
    status,
    autoRenew: raw.autoRenew !== false,
  };
}

/**
 * Berechnet den aktuellen Status aus den Datumsfeldern.
 * - paidUntil > now → active
 * - sonst trialEnd > now → trial
 * - sonst gespeicherter Sperr-Status (grace/suspended/deleted_pending), Default grace
 * Persistiert den Übergang, wenn er sich vom gespeicherten Status unterscheidet.
 */
export function getEffectiveStatus(sub: Subscription): SubStatus {
  const now = Date.now();
  let computed: SubStatus;
  if (sub.paidUntil && new Date(sub.paidUntil).getTime() > now) {
    computed = "active";
  } else if (new Date(sub.trialEnd).getTime() > now) {
    computed = "trial";
  } else {
    // Karenz/Sperre/Lösch-Vormerk bleibt erhalten — Sub b setzt diese Status.
    computed = sub.status === "suspended" || sub.status === "deleted_pending"
      ? sub.status
      : "grace";
  }
  if (computed !== sub.status) {
    sub.status = computed;
    saveSubscription(sub);
  }
  return computed;
}

/**
 * Gibt true zurueck wenn der Nutzer Zugang zur App hat. Trial, Aktiv und Karenz
 * laufen voll (Karenz zeigt nur einen Banner — Aufgabe 1168 Sub b); Suspended
 * und Deleted-Pending sperren die App auf den SubscriptionTab.
 */
export function hasAccess(sub: Subscription | null): boolean {
  if (!sub) return true; // Kein Abo-Objekt = Legacy-Account, Zugang erlauben
  const status = getEffectiveStatus(sub);
  return status === "trial" || status === "active" || status === "grace";
}

/** True wenn das Konto in Karenz ist (Banner-Pfad, 7-Tage-Countdown). */
export function isInGrace(sub: Subscription | null): boolean {
  if (!sub) return false;
  return getEffectiveStatus(sub) === "grace";
}

/** True wenn das Konto gesperrt oder vor Löschung ist (Vollbild-Sperre). */
export function isPaySuspended(sub: Subscription | null): boolean {
  if (!sub) return false;
  const status = getEffectiveStatus(sub);
  return status === "suspended" || status === "deleted_pending";
}

/**
 * Anzahl Tage bis die Karenz endet und die Sperre beginnt. paidUntil + 7 Tage =
 * Sperr-Start. Liefert 0 wenn paidUntil fehlt oder Karenz vorbei.
 */
export function graceDaysRemaining(sub: Subscription | null): number {
  if (!sub) return 0;
  const reference = sub.paidUntil ?? sub.trialEnd;
  if (!reference) return 0;
  const suspendStart = new Date(reference).getTime() + 7 * 24 * 60 * 60 * 1000;
  return Math.max(0, Math.ceil((suspendStart - Date.now()) / (24 * 60 * 60 * 1000)));
}

/**
 * Bucht 1 € auf das Konto und schiebt paidUntil um 30 Tage weiter.
 * Wenn paidUntil noch in der Zukunft liegt, wird ab dort verlängert (kein Verlust).
 * Status wechselt nach `active`.
 */
export function topUpAccount(): Subscription | null {
  const sub = loadSubscription();
  if (!sub) return null;

  sub.paidUntil = extendPaidUntil(sub.paidUntil);
  sub.status = "active";
  saveSubscription(sub);
  // Sub b (1168): Server-Session sofort aktualisieren. WS-Listener in App.tsx
  // schickt ein pay_update, damit ein gesperrtes Konto auch ohne Reconnect direkt
  // wieder Chats/Calls senden kann.
  try {
    window.dispatchEvent(new CustomEvent("aregoland-pay-topup", {
      detail: { paidUntil: sub.paidUntil },
    }));
  } catch {}
  return sub;
}

/** Setzt Auto-Verlaengerung fuer das Haupt-Abo. */
export function setAutoRenew(renew: boolean): void {
  const sub = loadSubscription();
  if (!sub) return;
  sub.autoRenew = renew;
  saveSubscription(sub);
}

/**
 * Map auf das Server-Schema. Sub b (1168): Server versteht alle fünf Status-Werte
 * direkt; die Funktion existiert noch als Hinweis am Aufrufer („dies ist die
 * Wire-Form"). Status-Hoheit liegt server-seitig — der Wert ist nur Initial-Hint
 * für neue Konten und bei Top-Up.
 */
export function toServerStatus(status: SubStatus): SubStatus {
  return status;
}

/** Verbleibende Tage bis zu einem Datum. */
export function daysUntil(iso: string): number {
  return Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / (1000 * 60 * 60 * 24)));
}

// 1227e (Card 9.6 / 1227-Strategie): Pay-as-you-go-Speicher-Tier-System
// (`STORAGE_TIERS`, `StorageQuota`, `setStorageAutoRenew`, `activateStorageTier`,
// `getActiveStorageTier`, `hasStorageAvailable`, `updateStorageUsed`) ist
// entfernt — Aregoland verkauft keinen Speicher mehr (1227b). Endkunden
// bringen ihren eigenen Speicher mit (PC-Wolke 1227a, OneDrive/Google Drive
// 1224c, eigener Server 1224d), pro Top-Ordner über die Provider-Kette
// (Card 10.2).
