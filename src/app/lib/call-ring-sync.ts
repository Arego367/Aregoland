/**
 * Anruf-Klingel-Koordination zwischen den eigenen Geräten (Aufgabe 506, Multi-Device).
 *
 * Ein eingehender Anruf fächert per Fan-out (call-orchestrator) auf ALLE eigenen
 * Geräte des Kontos auf — Handy UND PC klingeln gleichzeitig. Nimmt der Nutzer auf
 * EINEM Gerät ab oder legt dort auf, sollen die anderen Geräte SOFORT aufhören zu
 * klingeln. Der Fan-out des Anrufers deckt das nur für den Annahme-Fall ab
 * (first-answer-wins → Hangup an die übrigen); beim ABLEHNEN auf einem Gerät
 * weiß der Anrufer nicht, dass der ganze Mensch ablehnt, und klingelt das andere
 * eigene Gerät weiter bis zum 30s-Timeout (Aras: „lege ich aufs Handy auf, klingelt
 * der PC weiter — sollte beides aufgelegt werden").
 *
 * Lösung: Sobald ein eigenes Gerät einen eingehenden Anruf annimmt/ablehnt, meldet
 * es das über den `device-sync`-Kanal (`call_handled`) an die Schwester-Geräte. Die
 * beenden ihren Ring für genau diesen Anrufer. Korreliert wird über die
 * `callerDeviceId` (das anrufende Gerät) — alle eigenen Geräte klingeln für DENSELBEN
 * Anrufer, der den Fan-out gestartet hat.
 *
 * Server speichert nichts: reines P2P-Relay des E2E-verschlüsselten device-sync-Pakets.
 * Best-effort — ist ein Schwester-Gerät offline, hört es ohnehin nichts mehr (es
 * klingelt nicht).
 */

import { getDeviceSync, type DeviceSyncEvent } from "@/app/lib/device-sync";

/** Window-Event, das die Klingel-Empfänger (Banner in App.tsx, ChatScreen) hören. */
export const CALL_HANDLED_ELSEWHERE_EVENT = "aregoland-call-handled-elsewhere";

export interface CallHandledElsewhereDetail {
  /** Das anrufende Gerät — eigene Geräte mit demselben Anrufer beenden den Ring. */
  callerDeviceId: string;
}

function nowIso(): string {
  return new Date().toISOString();
}

/**
 * Den eigenen Geräten melden, dass DIESES Gerät den eingehenden Anruf von
 * `callerDeviceId` behandelt hat (angenommen oder abgelehnt). Die Schwester-Geräte
 * beenden daraufhin ihren Ring. Best-effort.
 */
export function notifyCallHandledElsewhere(callerDeviceId: string): void {
  if (!callerDeviceId) return;
  getDeviceSync()
    .broadcast({ type: "call_handled", callerDeviceId, ts: nowIso() })
    .catch(() => {});
}

// ── Empfangs-Listener am Device-Sync registrieren (idempotent) ───────────────

let wired = false;

export function initCallRingSync(): void {
  if (wired) return;
  wired = true;
  getDeviceSync().onEvent((event: DeviceSyncEvent) => {
    if (event.type !== "call_handled" || !event.callerDeviceId) return;
    // Die Klingel-Oberflächen (Banner / ChatScreen-Overlay) hören dieses Event und
    // beenden den Ring, wenn ihr aktueller eingehender Anruf von diesem Anrufer kommt.
    window.dispatchEvent(
      new CustomEvent<CallHandledElsewhereDetail>(CALL_HANDLED_ELSEWHERE_EVENT, {
        detail: { callerDeviceId: event.callerDeviceId },
      }),
    );
  });
}
