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

export type SubStatus = "trial" | "active" | "grace" | "suspended" | "deleted_pending";

export interface Subscription {
  createdAt: string;
  trialEnd: string;
  paidUntil: string | null;
  status: SubStatus;
  autoRenew: boolean;
}

const STORAGE_KEY = "aregoland_subscription";
const TRIAL_DAYS = 7;
const TOP_UP_DAYS = 30;
const TOP_UP_PRICE = 1;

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

/** Gibt true zurueck wenn der Nutzer Zugang zur App hat (Trial oder aktives Abo). */
export function hasAccess(sub: Subscription | null): boolean {
  if (!sub) return true; // Kein Abo-Objekt = Legacy-Account, Zugang erlauben
  const status = getEffectiveStatus(sub);
  return status === "trial" || status === "active";
}

/**
 * Bucht 1 € auf das Konto und schiebt paidUntil um 30 Tage weiter.
 * Wenn paidUntil noch in der Zukunft liegt, wird ab dort verlängert (kein Verlust).
 * Status wechselt nach `active`.
 */
export function topUpAccount(): Subscription | null {
  const sub = loadSubscription();
  if (!sub) return null;

  const now = Date.now();
  const base = sub.paidUntil && new Date(sub.paidUntil).getTime() > now
    ? new Date(sub.paidUntil)
    : new Date(now);
  const next = new Date(base);
  next.setDate(next.getDate() + TOP_UP_DAYS);

  sub.paidUntil = next.toISOString();
  sub.status = "active";
  saveSubscription(sub);
  return sub;
}

/** Setzt Auto-Verlaengerung fuer das Haupt-Abo. */
export function setAutoRenew(renew: boolean): void {
  const sub = loadSubscription();
  if (!sub) return;
  sub.autoRenew = renew;
  saveSubscription(sub);
}

/** Setzt Auto-Verlaengerung fuer den Zusatz-Speicher. */
export function setStorageAutoRenew(renew: boolean): void {
  const quota = loadStorageQuota();
  if (!quota) return;
  quota.autoRenew = renew;
  saveStorageQuota(quota);
}

/**
 * Map auf das alte Server-Schema (`'trial' | 'active' | 'expired'`).
 * Server akzeptiert (Stand vor Sub b) nur diese drei Werte; grace/suspended/
 * deleted_pending übersetzen wir in 'expired'. Sub b stellt den Server um und
 * kann diese Funktion dann fallen lassen.
 */
export function toServerStatus(status: SubStatus): "trial" | "active" | "expired" {
  if (status === "trial" || status === "active") return status;
  return "expired";
}

// ── ARE-308 Phase 4: Zusatz-Speicher für Fotos & Videos ─────────────────────

export interface StorageTier {
  id: string;
  gb: number;
  priceMonthly: number; // EUR pro Monat
  label: string;        // z.B. "5 GB", "20 GB"
}

export const STORAGE_TIERS: StorageTier[] = [
  { id: 'free',   gb: 0,   priceMonthly: 0,   label: '0 GB (Standard)' },
  { id: '5gb',    gb: 5,   priceMonthly: 1,   label: '5 GB' },
  { id: '20gb',   gb: 20,  priceMonthly: 3,   label: '20 GB' },
  { id: '50gb',   gb: 50,  priceMonthly: 5,   label: '50 GB' },
  { id: '100gb',  gb: 100, priceMonthly: 8,   label: '100 GB' },
];

export interface StorageQuota {
  tierId: string;
  usedBytes: number;
  activatedAt: string;
  autoRenew: boolean;
}

const STORAGE_KEY_QUOTA = 'aregoland_storage_quota';

/** Lädt die Speicher-Quota aus localStorage. */
export function loadStorageQuota(): StorageQuota | null {
  const raw = localStorage.getItem(STORAGE_KEY_QUOTA);
  if (!raw) return null;
  try { return JSON.parse(raw) as StorageQuota; } catch { return null; }
}

/** Speichert die Speicher-Quota. */
export function saveStorageQuota(quota: StorageQuota): void {
  localStorage.setItem(STORAGE_KEY_QUOTA, JSON.stringify(quota));
}

/** Aktiviert einen Speicher-Tier (setzt Abo voraus). */
export function activateStorageTier(tierId: string): StorageQuota | null {
  const tier = STORAGE_TIERS.find(t => t.id === tierId);
  if (!tier) return null;

  // Abo prüfen — Zusatz-Speicher nur mit aktivem Abo
  const sub = loadSubscription();
  if (!sub || !hasAccess(sub)) return null;

  const quota: StorageQuota = {
    tierId,
    usedBytes: loadStorageQuota()?.usedBytes ?? 0,
    activatedAt: new Date().toISOString(),
    autoRenew: loadStorageQuota()?.autoRenew ?? true,
  };
  saveStorageQuota(quota);
  return quota;
}

/** Gibt den aktiven Tier zurück (oder den Free-Tier). */
export function getActiveStorageTier(): StorageTier {
  const quota = loadStorageQuota();
  if (!quota) return STORAGE_TIERS[0];
  return STORAGE_TIERS.find(t => t.id === quota.tierId) ?? STORAGE_TIERS[0];
}

/** Prüft ob noch Speicherplatz verfügbar ist. */
export function hasStorageAvailable(additionalBytes: number = 0): boolean {
  const quota = loadStorageQuota();
  if (!quota) return false;
  const tier = STORAGE_TIERS.find(t => t.id === quota.tierId);
  if (!tier || tier.gb === 0) return false;
  return (quota.usedBytes + additionalBytes) <= tier.gb * 1024 * 1024 * 1024;
}

/** Aktualisiert den belegten Speicher (z.B. nach Upload). */
export function updateStorageUsed(usedBytes: number): void {
  const quota = loadStorageQuota();
  if (!quota) return;
  quota.usedBytes = usedBytes;
  saveStorageQuota(quota);
}

/** Formatiert ein ISO-Datum als deutsches Datum (TT.MM.JJJJ). */
export function formatDateDE(iso: string): string {
  const d = new Date(iso);
  return `${d.getDate().toString().padStart(2, '0')}.${(d.getMonth() + 1).toString().padStart(2, '0')}.${d.getFullYear()}`;
}

/** Verbleibende Tage bis zu einem Datum. */
export function daysUntil(iso: string): number {
  return Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / (1000 * 60 * 60 * 24)));
}
