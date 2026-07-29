/**
 * Aregoland — Generische Pay-Status-Maschine (1168 Sub c)
 *
 * Eine Helper-Lib, von Nutzer-Konto und Raum-Abo gleichermaßen konsumiert. Die
 * gesamte Karenz-/Sperre-/Lösch-Mechanik (7d → 30d → Hard-Delete) hängt an
 * `paidUntil` (= Wire-Form `abo_gueltig_bis` / `paid_until`). Wer eine Entity
 * mit Abo-Verhalten ausstattet, importiert hier — Server-Spiegel:
 * `signaling-server/server.js` → `computePayStatusFromExpiry` mit identischer
 * Logik.
 */

export type PayStatus = "trial" | "active" | "grace" | "suspended" | "deleted_pending";

/**
 * Zentraler Schalter: durchsetzt die Pay-Achse überhaupt jemand?
 *
 * `false` = Aregoland ist kostenlos. Kein Haus kostet Geld, nichts läuft ab,
 * nichts wird wegen Nichtzahlung gesperrt oder gelöscht. Die Mechanik bleibt
 * vollständig erhalten und ist stillgelegt, nicht ausgebaut — steigen die
 * Server-Kosten irgendwann, wird hier auf `true` geschaltet.
 *
 * Beim Wiedereinschalten mit-umlegen:
 *   * Server-Spiegel `SPACE_PAY_ENFORCEMENT` in `signaling-server/server.js`
 *   * die beiden UI-Blöcke in `SpacesScreen.tsx` (Abo-Abschnitt in den
 *     Haus-Einstellungen, Premium-Hinweis beim Haus-Erstellen) hängen bereits
 *     an dieser Konstante und kommen von selbst zurück.
 */
export const PAY_ENFORCEMENT_ENABLED = false;

export const PAY_GRACE_DAYS = 7;
export const PAY_SUSPEND_DAYS = 30;
export const PAY_DELETE_DAY = PAY_GRACE_DAYS + PAY_SUSPEND_DAYS;
export const PAY_TRIAL_DAYS = 7;
export const PAY_TOP_UP_DAYS = 30;
export const PAY_TOP_UP_PRICE = 1;

const DAY_MS = 24 * 60 * 60 * 1000;

export function computePayStatusFromExpiry(
  currentStatus: PayStatus | null | undefined,
  expiryIso: string | null | undefined,
  now: number = Date.now(),
): PayStatus {
  // Stillgelegt (kostenlos): jede Entity ist dauerhaft „active". Damit fallen
  // Karenz, Sperre und Lösch-Vormerk an JEDER Auswertungsstelle weg — auch für
  // Bestands-Häuser, deren gespeichertes paidUntil längst abgelaufen ist.
  if (!PAY_ENFORCEMENT_ENABLED) return "active";
  if (!expiryIso) return currentStatus ?? "trial";
  const validUntil = new Date(expiryIso).getTime();
  if (Number.isNaN(validUntil)) return currentStatus ?? "trial";
  if (validUntil > now) {
    return currentStatus === "trial" ? "trial" : "active";
  }
  const deltaDays = (now - validUntil) / DAY_MS;
  if (deltaDays >= PAY_DELETE_DAY) return "deleted_pending";
  if (deltaDays >= PAY_GRACE_DAYS) return "suspended";
  return "grace";
}

/** Tage bis die Karenz-Phase endet und die Sperre beginnt. */
export function graceDaysRemaining(expiryIso: string | null | undefined, now: number = Date.now()): number {
  if (!expiryIso) return 0;
  const suspendStart = new Date(expiryIso).getTime() + PAY_GRACE_DAYS * DAY_MS;
  return Math.max(0, Math.ceil((suspendStart - now) / DAY_MS));
}

/** Tage bis die Sperre endet und das Konto / der Raum hart gelöscht wird. */
export function deleteDaysRemaining(expiryIso: string | null | undefined, now: number = Date.now()): number {
  if (!expiryIso) return 0;
  const deleteAt = new Date(expiryIso).getTime() + PAY_DELETE_DAY * DAY_MS;
  return Math.max(0, Math.ceil((deleteAt - now) / DAY_MS));
}

export function daysUntilIso(iso: string | null | undefined, now: number = Date.now()): number {
  if (!iso) return 0;
  return Math.max(0, Math.ceil((new Date(iso).getTime() - now) / DAY_MS));
}

/** Status erlaubt volle Funktion (trial + active). */
export function isPayUnrestricted(status: PayStatus): boolean {
  return status === "trial" || status === "active";
}

/** Karenz: Banner anzeigen, App/Raum läuft weiter. */
export function isPayInGrace(status: PayStatus): boolean {
  return status === "grace";
}

/** Schreib-Sperre: Senden, Posten, Anrufen blockiert. */
export function isPayRestricted(status: PayStatus): boolean {
  return status === "suspended" || status === "deleted_pending";
}

/**
 * Liefert den paidUntil-Wert nach einer Trial-Initialisierung (jetzt + 7 Tage).
 */
export function makeTrialPaidUntil(now: number = Date.now()): string {
  return new Date(now + PAY_TRIAL_DAYS * DAY_MS).toISOString();
}

/**
 * Liefert den paidUntil-Wert nach einer Aufladung. Liegt der bisherige Wert in
 * der Zukunft, wird ab dort verlängert (kein Verlust durch frühe Aufladung).
 */
export function extendPaidUntil(currentIso: string | null | undefined, now: number = Date.now()): string {
  const base = currentIso && new Date(currentIso).getTime() > now
    ? new Date(currentIso).getTime()
    : now;
  return new Date(base + PAY_TOP_UP_DAYS * DAY_MS).toISOString();
}

/** Formatiert ein ISO-Datum als deutsches Datum (TT.MM.JJJJ). */
export function formatDateDE(iso: string): string {
  const d = new Date(iso);
  return `${d.getDate().toString().padStart(2, "0")}.${(d.getMonth() + 1).toString().padStart(2, "0")}.${d.getFullYear()}`;
}
