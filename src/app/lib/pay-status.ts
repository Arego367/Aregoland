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

import { queryCard, CoreCard } from "@/app/lib/core/app-core";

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
 *
 * OFFEN, sobald hier `true` steht — und heute FOLGENLOS, weil `suspended` und
 * `deleted_pending` mit dem Flag gar nicht erreichbar sind (siehe
 * `computePayStatusFromExpiry` gleich unten: bei `false` kommt bedingungslos
 * `"active"` heraus, Sperr-Banner und Sperr-Overlay in `SpacesScreen.tsx` können
 * also nicht auslösen):
 *
 *   Ein Mitglied bekommt den Server-Zahlstand seines Hauses
 *   (`GET /spaces/:id/subscription`) erst, NACHDEM der Gründer die
 *   Anwesenheits-Liste des Hauses veröffentlicht hat — vorher gilt es dem
 *   Server als Fremder (`provenSpaceInsider`, 1273 Schritt D; der Server führt
 *   bewusst keinen Mitglieder-Roster, S2). In genau diesem Fenster behält es
 *   seinen alten lokalen Stand, und wer nach der Sperre dazugekommen ist, hat
 *   gar keinen: der Raum sieht dann unauffällig aus, obwohl er gesperrt ist,
 *   und der Mensch erfährt keinen Grund (P14). Nach P16 müsste dort der
 *   sichere Zustand stehen bleiben, nicht der freiere.
 *
 *   Das Fenster schließt sich, sobald der Gründer die App öffnet — aber nicht,
 *   wenn er nur ein Zweitgerät benutzt (die Veröffentlichung läuft nur auf dem
 *   Hauptgerät) oder wenn sein Konto zum Unterschreiben eine Berührung verlangt
 *   (dann gibt es nach einem Fehlschlag ausdrücklich keine stille Wiederholung).
 *
 *   Wer das Flag umlegt, entscheidet das mit: entweder der Sperr-Stand bekommt
 *   einen Weg, der nicht daran hängt, ob der Gründer zuletzt in der App war,
 *   oder ein Haus ohne belegbaren Stand zeigt sich dem Mitglied nicht als
 *   unauffällig. (Gemessen vom Tester in 1273; die Mechanik dahinter steht in
 *   Card 6.59.)
 */
export const PAY_ENFORCEMENT_ENABLED = false;

export const PAY_GRACE_DAYS = 7;
export const PAY_SUSPEND_DAYS = 30;
export const PAY_DELETE_DAY = PAY_GRACE_DAYS + PAY_SUSPEND_DAYS;
export const PAY_TRIAL_DAYS = 7;
export const PAY_TOP_UP_DAYS = 30;
export const PAY_TOP_UP_PRICE = 1;

/*
 * 4455d: the machine runs in the core's account card (part `pay`, start
 * module, `core/src/cards/account/pay.rs`) with its own copy of the switch and
 * the day counts — the constants above stay as declarations for the screens,
 * the vectors hold both equal. Here: the German date display (the device's
 * zone).
 */
function payAsk<T>(question: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.Account, { pay: question });
}
/** A day count; `NaN` crosses as `null`. */
function count(v: number | null): number {
  return v === null ? NaN : v;
}

export function computePayStatusFromExpiry(
  currentStatus: PayStatus | null | undefined,
  expiryIso: string | null | undefined,
  now: number = Date.now(),
): PayStatus {
  return payAsk<PayStatus>({ q: "status", current: currentStatus ?? undefined, expiry: expiryIso ?? undefined, now });
}

/** Tage bis die Karenz-Phase endet und die Sperre beginnt. */
export function graceDaysRemaining(expiryIso: string | null | undefined, now: number = Date.now()): number {
  return count(payAsk<number | null>({ q: "graceDays", expiry: expiryIso ?? undefined, now }));
}

/** Tage bis die Sperre endet und das Konto / der Raum hart gelöscht wird. */
export function deleteDaysRemaining(expiryIso: string | null | undefined, now: number = Date.now()): number {
  return count(payAsk<number | null>({ q: "deleteDays", expiry: expiryIso ?? undefined, now }));
}

export function daysUntilIso(iso: string | null | undefined, now: number = Date.now()): number {
  return count(payAsk<number | null>({ q: "daysUntil", iso: iso ?? undefined, now }));
}

/** Status erlaubt volle Funktion (trial + active). */
export function isPayUnrestricted(status: PayStatus): boolean {
  return payAsk<boolean>({ q: "is", status, what: "unrestricted" });
}

/** Karenz: Banner anzeigen, App/Raum läuft weiter. */
export function isPayInGrace(status: PayStatus): boolean {
  return payAsk<boolean>({ q: "is", status, what: "grace" });
}

/** Schreib-Sperre: Senden, Posten, Anrufen blockiert. */
export function isPayRestricted(status: PayStatus): boolean {
  return payAsk<boolean>({ q: "is", status, what: "restricted" });
}

/**
 * Liefert den paidUntil-Wert nach einer Trial-Initialisierung (jetzt + 7 Tage).
 */
export function makeTrialPaidUntil(now: number = Date.now()): string {
  return payAsk<string>({ q: "trial", now });
}

/**
 * Liefert den paidUntil-Wert nach einer Aufladung. Liegt der bisherige Wert in
 * der Zukunft, wird ab dort verlängert (kein Verlust durch frühe Aufladung).
 */
export function extendPaidUntil(currentIso: string | null | undefined, now: number = Date.now()): string {
  return payAsk<string>({ q: "extend", current: currentIso ?? undefined, now });
}

/** Formatiert ein ISO-Datum als deutsches Datum (TT.MM.JJJJ). */
export function formatDateDE(iso: string): string {
  const d = new Date(iso);
  return `${d.getDate().toString().padStart(2, "0")}.${(d.getMonth() + 1).toString().padStart(2, "0")}.${d.getFullYear()}`;
}
