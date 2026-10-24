/**
 * App-Sperre-Wiederherstellung (Aufgabe 316b; seit 1077 rein lokal).
 *
 * Wer seine PIN vergisst und keine (funktionierende) Biometrie hat, sperrt sich
 * sonst dauerhaft aus dem `LockScreen` aus. Dieser Pfad erlaubt dem Konto-
 * Inhaber, die Sperre auf SEINEM Gerät aufzuheben, indem er den Wert eingibt,
 * gegen den dieses Gerät aufsperrt (`auth/unlock-secret.ts`).
 *
 * DAS LOCH, DAS DAS HIER SCHLIESST: Bis hierher ging der eingetippte Wert an den
 * SERVER (`POST /eudi/recover`), und dessen ANTWORT entschied, ob die Sperre
 * fällt (`res.found` + Konto-Zugehörigkeit). Damit hing die Tür an einem
 * Server-Ja statt an einem Nachweis: eine gefälschte `found:true`-Antwort machte
 * sie auf (S10 — keine Antwort ist ein Nein, aber eine erfundene ist kein Ja).
 * Den öffnenden Wert kannte der Server ohnehin, er liegt bei ihm im Klartext
 * (`user_auth.eudi_hash`) — der Satz „auch der Server kann die Sperre nicht
 * aufheben" war schlicht falsch (S7). Diese Stelle war die fünfte und schlechteste
 * Entsperr-Stelle; die vier anderen verglichen wenigstens schon lokal.
 *
 * Jetzt läuft der Vergleich über `verifyUnlockInput()` — dieselbe EINE Prüfung
 * wie überall sonst (1061). Es geht nichts hinaus, und es gibt keine Antwort
 * mehr, die jemand fälschen könnte.
 *
 * ÜBERGANG — niemand sperrt sich aus: Ein Gerät, auf dem noch nie ein
 * Entsperr-Geheimnis angelegt wurde, öffnet weiter mit dem Konto-Anker
 * (`eudi_hash`). Das steckt in `verifyUnlockInput` und gilt hier wie überall.
 * Solange es so ist, kennt der Server den öffnenden Wert — der Sperrbildschirm
 * sagt dann auch genau das (`settings.unlockTruthLegacy`).
 *
 * KEIN UMWEG (bewusste Produktentscheidung, Aufgabe 316o): Der eigene Wert ist
 * der EINZIGE Weg zurück — kein Dritter, kein Kontakt-Code, keine Verwalter-
 * Freigabe, keine E-Mail/SMS. Niemand sonst kann reinlassen. Preis: Wer ihn
 * verliert, hat keinen Umweg (auch wir nicht — und das stimmt jetzt).
 *
 * METHODE ISOLIERT: Der `LockScreen` ruft nur `recoverAppLock*()` auf. Der
 * einzige geplante Tausch ist das echte EUDI-Wallet, das den heutigen
 * Übergangs-Anker ablöst — dann ändert sich allein diese Datei, nicht die
 * UI-Mechanik.
 */

import { hasNoUnlockValue, verifyUnlockInput } from "./unlock-secret";
// 3642bj: the outcome rule runs in the core (`app_lock.rs`, `recover`); the
// unlock secret's answers (card 2.7.7) go in as inputs.
import { appLockAct, unlockWaitMs } from "./app-lock";

export type AppLockRecoveryResult = "ok" | "mismatch" | "no_value" | "wait";

/**
 * Hebt die App-Sperre auf, wenn der eingetippte Wert stimmt. Läuft synchron —
 * es gibt nichts mehr zu warten, der Vergleich ist eine lokale Prüfung.
 *
 *  - `ok`       — Wert stimmt, PIN + Biometrie sind entfernt.
 *  - `mismatch` — Wert stimmt nicht.
 *  - `no_value` — auf diesem Gerät liegt gar kein öffnender Wert: weder ein
 *                 eigenes Entsperr-Geheimnis noch ein Konto-Anker für den
 *                 Übergang. Ohne diesen eigenen Ausgang liefe der Mensch endlos
 *                 gegen „stimmt nicht", obwohl keine Eingabe je passen kann.
 *
 * Die früheren Ausgänge `not_found` und `wrong_account` sind mit dem Server-
 * Rundlauf weggefallen: Es gibt keine Registry mehr, in der ein Wert fehlen oder
 * zu einem fremden Konto gehören könnte — verglichen wird gegen den Wert DIESES
 * Geräts. Der frühere `error` (Netz-Fehler, kein lokales Konto) hat ebenfalls
 * keinen Gegenstand mehr: es gibt kein Netz im Weg, und ohne Konto ist die Frage
 * nicht mehr „gehört der Nachweis hierher", sondern nur noch „liegt hier ein
 * öffnender Wert" — genau das ist `no_value`.
 */
export function recoverAppLockByUnlockSecret(input: string): AppLockRecoveryResult {
  // 1261: EINE Stelle für diese Bedingung (`hasNoUnlockValue`) — sie hängt an
  // sechs Stellen dran und war ausgeschrieben schon einmal auseinandergelaufen.
  // 2941j: dieselbe Bremse wie an der PIN — EIN Zähler für beide Wege. `wait`
  // = gar nicht geprüft, zählt nicht mit — darum wird der Wert erst verglichen,
  // wenn keine Wartezeit steht. Die Reihenfolge der Ausgänge hält der Kern.
  const noValue = hasNoUnlockValue();
  const inputMatches = !noValue && unlockWaitMs() <= 0 && verifyUnlockInput(input);
  const mono = typeof performance !== "undefined" && typeof performance.now === "function" ? performance.now() : 0;
  return appLockAct<AppLockRecoveryResult>({ op: "recover", noValue, inputMatches, mono });
}
