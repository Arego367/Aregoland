/**
 * App-Sperre-Wiederherstellung (Aufgabe 316b).
 *
 * Wer seine PIN vergisst und keine (funktionierende) Biometrie hat, sperrt sich
 * sonst dauerhaft aus dem `LockScreen` aus — bisher gab es keinen Weg zurück.
 * Dieser Pfad erlaubt dem Konto-Inhaber, die Sperre auf SEINEM Gerät aufzuheben,
 * indem er seinen EUDI-Nachweis erbringt.
 *
 * Die App-Sperre ist eine reine Geräte-Hürde (kein Identitäts-Faktor), deshalb
 * genügt als Wiederherstellung ein Eigentümer-Nachweis für das Konto dieses
 * Geräts. Heute ist das der EUDI-Hash (derselbe Nachweis wie bei der Konto-
 * Wiederherstellung im Willkommens-Flow / `recoverByEudiHash`).
 *
 * EUDI-ONLY (bewusste Produktentscheidung, Aufgabe 316o): Der eigene EUDI-
 * Nachweis ist der EINZIGE Weg zurück — bewusst keine Hintertür: kein Dritter,
 * kein Kontakt-Code, keine Verwalter-Freigabe, keine E-Mail/SMS. Nur der eigene
 * Nachweis öffnet die Sperre, niemand sonst kann reinlassen. Preis: Wer seinen
 * EUDI-Nachweis verliert, hat keinen Umweg (auch wir nicht).
 *
 * METHODE ISOLIERT: Der `LockScreen` ruft nur `recoverAppLock*()` auf. Der
 * einzige geplante Tausch ist das echte EUDI-Wallet, das den heutigen EUDI-Hash
 * 1:1 ersetzt — dann ändert sich allein diese Datei, nicht die UI-Mechanik.
 */

import { loadIdentity, recoverByEudiHash } from "./identity";
import { resetAppLock } from "./app-lock";

export type AppLockRecoveryResult =
  | "ok"
  | "not_found"
  | "wrong_account"
  | "error";

/**
 * Versucht, die App-Sperre über den EUDI-Nachweis aufzuheben.
 *
 *  - `ok`            — Nachweis gehört zum Konto dieses Geräts, Sperre entfernt.
 *  - `not_found`     — Hash ist nirgends registriert.
 *  - `wrong_account` — Hash gehört zu einem anderen Konto (kein gültiger
 *                      Eigentümer-Nachweis für diese Sperre).
 *  - `error`         — leere Eingabe, kein lokales Konto oder Server-Fehler.
 */
export async function recoverAppLockByEudiHash(
  hash: string,
): Promise<AppLockRecoveryResult> {
  const normalized = hash.trim();
  if (!normalized) return "error";

  const me = loadIdentity();
  if (!me) return "error";

  let res;
  try {
    res = await recoverByEudiHash(normalized);
  } catch {
    return "error";
  }
  if (!res.found) return "not_found";

  // Der Nachweis muss zum Konto DIESES Geräts gehören — sonst könnte ein
  // beliebiger gültiger Hash eine fremde Geräte-Sperre aufheben.
  const matchesAccount =
    res.existing.deviceId === me.deviceId ||
    res.existing.linkedIdentities.some((d) => d.deviceId === me.deviceId);
  if (!matchesAccount) return "wrong_account";

  resetAppLock();
  return "ok";
}
