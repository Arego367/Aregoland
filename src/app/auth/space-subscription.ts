/**
 * Aregoland — Raum-Abo (1168 Sub c)
 *
 * Pay-as-you-go pro Raum: 1 € lädt für 30 Tage. Bei Raum-Erstellung läuft ein
 * 7-Tage-Trial, danach kann der Gründer aufladen oder den Raum verfallen
 * lassen. Karenz (7d) → Sperre (30d) → Hard-Delete läuft identisch zum
 * Nutzer-Konto (siehe `auth/subscription.ts`).
 *
 * Server ist die Wahrheit — der Client hält Wire-Felder am Space-Objekt
 * (`paidUntil`, `autoRenew`, `payStatus`). Der Status wird beim Auth-Handshake
 * via Sync-/Init-Endpoint übernommen.
 */

import {
  computePayStatusFromExpiry,
  graceDaysRemaining as graceDaysFromExpiry,
  deleteDaysRemaining as deleteDaysFromExpiry,
  extendPaidUntil,
  isPayInGrace,
  isPayRestricted,
  isPayUnrestricted,
  makeTrialPaidUntil,
  type PayStatus,
} from "@/app/lib/pay-status";

export type SpacePayStatus = PayStatus;

export interface SpacePayState {
  paidUntil: string | null;
  autoRenew: boolean;
  payStatus: SpacePayStatus;
}

/**
 * Initialisiert ein Raum-Abo bei der Erstellung mit 7-Tage-Trial.
 */
export function makeInitialSpacePayState(now: number = Date.now()): SpacePayState {
  return {
    paidUntil: makeTrialPaidUntil(now),
    autoRenew: true,
    payStatus: "trial",
  };
}

/** Effektiven Status aus paidUntil ableiten. Trial wird beibehalten, solange paidUntil > now. */
export function effectiveSpacePayStatus(
  state: Pick<SpacePayState, "payStatus" | "paidUntil">,
  now: number = Date.now(),
): SpacePayStatus {
  return computePayStatusFromExpiry(state.payStatus, state.paidUntil, now);
}

/** Karenz-Countdown (Tage bis Sperre einsetzt). */
export function spaceGraceDaysRemaining(
  state: Pick<SpacePayState, "paidUntil">,
  now: number = Date.now(),
): number {
  return graceDaysFromExpiry(state.paidUntil, now);
}

/** Lösch-Countdown (Tage bis Hard-Delete). */
export function spaceDeleteDaysRemaining(
  state: Pick<SpacePayState, "paidUntil">,
  now: number = Date.now(),
): number {
  return deleteDaysFromExpiry(state.paidUntil, now);
}

/** Banner für den Gründer? Karenz-Status zeigt die Aufforderung an. */
export function spaceShowsGraceBanner(state: Pick<SpacePayState, "payStatus" | "paidUntil">): boolean {
  return isPayInGrace(effectiveSpacePayStatus(state));
}

/** Mitglieder sehen Sperr-Overlay sobald der Raum gesperrt oder vor Löschung ist. */
export function spaceShowsSuspendedOverlay(state: Pick<SpacePayState, "payStatus" | "paidUntil">): boolean {
  return isPayRestricted(effectiveSpacePayStatus(state));
}

/** True wenn Schreib-Operationen erlaubt sind (Posten, Anrufen, Mitglied-Einladen). */
export function spaceWritesAllowed(state: Pick<SpacePayState, "payStatus" | "paidUntil">): boolean {
  const status = effectiveSpacePayStatus(state);
  return isPayUnrestricted(status) || isPayInGrace(status);
}

/**
 * Lokal-Update nach erfolgreichem Top-Up: paidUntil 30 Tage weiter, Status active.
 * Server-Persistenz läuft über `paySpaceSubscription` in `lib/spaces-api.ts`.
 */
export function applyTopUpToSpacePayState(state: SpacePayState, now: number = Date.now()): SpacePayState {
  return {
    paidUntil: extendPaidUntil(state.paidUntil, now),
    autoRenew: state.autoRenew,
    payStatus: "active",
  };
}

/**
 * Stellt sicher, dass ein aus localStorage geladener Space die Pay-Felder
 * besitzt. Für Alt-Räume ohne Abo-Stand: konservativ als „aktiv ohne Limit"
 * starten (paidUntil = makeTrialPaidUntil → 7d Schonfrist), damit das System
 * nicht alle Bestands-Räume sofort in Karenz schickt.
 */
export function ensureSpacePayState<T extends Partial<SpacePayState>>(
  space: T,
  now: number = Date.now(),
): T & SpacePayState {
  if (space.paidUntil && space.payStatus) {
    return space as T & SpacePayState;
  }
  return {
    ...space,
    paidUntil: space.paidUntil ?? makeTrialPaidUntil(now),
    autoRenew: space.autoRenew ?? true,
    payStatus: space.payStatus ?? "trial",
  };
}
