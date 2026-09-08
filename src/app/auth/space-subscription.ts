/**
 * Aregoland — Raum-Abo (stillgelegt)
 *
 * `PAY_ENFORCEMENT_ENABLED` (in `lib/pay-status.ts`) steht auf `false`: es gibt
 * keine Probezeit, keinen Ablauf, keine Karenz, keine Sperre und keine Löschung
 * wegen Nichtzahlung. Neue Häuser starten ohne Ablaufdatum, Bestands-Häuser mit
 * abgelaufenem Stand rechnen sich über `computePayStatusFromExpiry` dauerhaft
 * auf „active". Nach außen sagt die App dazu nichts — stillgelegt gibt es
 * nichts zu kaufen, also auch nichts zu nennen. Nicht wegen eines
 * Preis-Verbots: P15 verlangt umgekehrt, dass ein Betrag in Euro dabeisteht,
 * sobald etwas kostet. Verboten bleibt nur die Zusage in die Zukunft.
 *
 * Die Mechanik bleibt stehen (Pay-as-you-go pro Raum: 1 € lädt 30 Tage, 7 Tage
 * Probezeit, Karenz 7d → Sperre 30d → Hard-Delete), damit sie bei steigenden
 * Server-Kosten wieder eingeschaltet werden kann.
 *
 * Server ist die Wahrheit — der Client hält Wire-Felder am Space-Objekt
 * (`paidUntil`, `autoRenew`, `payStatus`). Der Status wird beim Auth-Handshake
 * via Sync-/Init-Endpoint übernommen.
 */

import {
  PAY_ENFORCEMENT_ENABLED,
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
 * Initialisiert ein Raum-Abo bei der Erstellung.
 *
 * Stillgelegt (kostenlos): ohne Ablaufdatum und dauerhaft „active" — es gibt
 * keine Probezeit, weil danach nichts kommt. Kein Ablaufdatum heißt außerdem:
 * selbst wenn die Durchsetzung später wieder eingeschaltet wird, kippt kein
 * Bestands-Haus rückwirkend in Karenz. Mit Durchsetzung: 7-Tage-Trial.
 */
export function makeInitialSpacePayState(now: number = Date.now()): SpacePayState {
  if (!PAY_ENFORCEMENT_ENABLED) {
    return { paidUntil: null, autoRenew: true, payStatus: "active" };
  }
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
 *
 * Stillgelegt (kostenlos): jedes Haus liest sich als „active" ohne Ablauf —
 * auch eines, das lokal noch ein altes `suspended` mit abgelaufenem Datum
 * gespeichert hat.
 */
export function ensureSpacePayState<T extends Partial<SpacePayState>>(
  space: T,
  now: number = Date.now(),
): T & SpacePayState {
  if (!PAY_ENFORCEMENT_ENABLED) {
    return {
      ...space,
      paidUntil: null,
      autoRenew: space.autoRenew ?? true,
      payStatus: "active",
    };
  }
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
