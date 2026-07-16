/**
 * Aregoland — OTA-Swap-Entscheidung der eingebetteten Hülle (Aufgabe 799).
 *
 * Reine Logik OHNE DOM/React — unit-getestet in
 * `tests/ota-swap-decision.smoke.mjs` (npx tsx).
 *
 * Kontext: Im eingebetteten Modell (Weg A) gibt es KEINEN Service-Worker. Ein
 * Versions-Drift-Reload hilft dort nur, wenn die Hülle das neue, SIGNIERTE
 * Bundle schon gestaged hat (Rust-Downloader, ota_downloader.rs) — sonst
 * serviert der Reload denselben Stand und verbrennt nur das Reload-Budget
 * (Frieren-Fix: kein Schleifen-Reload hinterm Splash). Diese Datei hält die
 * Entscheidung und das Budget-Rechnen als reine Funktionen zusammen;
 * version-sync.ts verdrahtet sie mit Store, Hülle und localStorage.
 */

/** Was der stille Auto-Updater der eingebetteten Hülle als Nächstes tun soll. */
export type OtaSwapAction =
  /** Ein ANDERES Bundle liegt bereit → Swap-Neustart lohnt (Budget beachten). */
  | "reload"
  /** Drift erkannt, aber nichts Neues gestaged → Downloader anstoßen, NICHT laden. */
  | "check"
  /** Kein Drift oder Server nicht erreichbar → nichts tun. */
  | "none";

export function decideOtaSwap(input: {
  /** Web-Bundle-Drift aus dem Versions-Store (`"ok"` = kein Drift). */
  driftState: "ok" | "soft" | "hard";
  /** Vom Server gemeldeter Commit (`null` = Server gerade nicht erreichbar). */
  serverCommit: string | null;
  /** Commit des LAUFENDEN Bundles (`__BUILD_COMMIT__`). */
  localCommit: string;
  /**
   * Version, die der nächste Start der Hülle serviert (Aktive-Version-Zeiger,
   * sonst Embed-Basis; `null` = unbekannt).
   */
  stagedVersion: string | null;
}): OtaSwapAction {
  if (input.driftState === "ok" || !input.serverCommit) return "none";
  // Ein Reload wechselt das Bundle NUR, wenn der Zeiger von der laufenden
  // Version abweicht — gleich oder unbekannt heißt: erst muss der Downloader
  // liefern, ein Reload jetzt wäre wirkungslos (und kostet Budget).
  if (input.stagedVersion && input.stagedVersion !== input.localCommit) {
    return "reload";
  }
  return "check";
}

// ── Stilles-Reload-Budget (Frieren-Fix), reine Rechnung ──────────────────────

export interface ReloadBudgetState {
  count: number;
  last: number;
}

/** Höchstens so viele stille Reloads je Commit-Paar pro Zeitfenster. */
export const RELOAD_ATTEMPT_MAX = 2;
export const RELOAD_ATTEMPT_WINDOW_MS = 6 * 60 * 60 * 1000;

/**
 * Budget-Rechnung zum stillen Reload: `prev` ist der gespeicherte Zählerstand
 * des Commit-Paars (`null` = noch keiner). Liegt der letzte Versuch länger als
 * das Fenster zurück, beginnt das Budget frisch. `allowed=false` → aufgebraucht,
 * nicht laden (der Aufrufer speichert dann auch nichts); sonst ist `next` der
 * zu speichernde neue Stand.
 */
export function nextReloadBudget(
  prev: ReloadBudgetState | null,
  now: number,
): { allowed: boolean; next: ReloadBudgetState } {
  let count = prev?.count ?? 0;
  const last = prev?.last ?? 0;
  if (now - last > RELOAD_ATTEMPT_WINDOW_MS) count = 0;
  if (count >= RELOAD_ATTEMPT_MAX) {
    return { allowed: false, next: { count, last } };
  }
  return { allowed: true, next: { count: count + 1, last: now } };
}
