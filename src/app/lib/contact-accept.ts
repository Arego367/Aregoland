/**
 * 2943 — Einen geprüften Kontakt-Code annehmen: die EINE Stelle.
 *
 * Drei Wege lösen einen Kontakt-Code ein — der getippte Kurzcode
 * (`AddContactScreen`), der Scan (`QRCodeScreen`) und der weitergeleitete Link
 * (`ContactLinkDialog`, `?qr=`). Der Link speicherte bis hierher NUR den Kontakt:
 * kein „gegenseitig", kein Chat, keine Signal-Linie, kein Sym-Pairing. Die
 * Gegenseite erfuhr nie davon, und der Einlöser betrat den Pair-Raum nie — ein
 * einseitiger Kontakt ohne Chat. Drei Abschriften derselben sechs Schritte
 * laufen auseinander (**A22**); darum stehen sie hier.
 *
 * Was hier NICHT steht: die Schranken (Kind-Hardlock, Mauer, Ablauf,
 * Schlüssel↔Kennung). Sie unterscheiden sich je Weg und bleiben beim Aufrufer —
 * diese Funktion setzt voraus, dass er sie geprüft hat.
 *
 * Doppelter Tipp: zwischen der Prüfung des Aufrufers und dem Verbrauchen des
 * Einmal-Werts lagen `await`s. Hier wird er unmittelbar vor dem Verbrauchen
 * noch einmal synchron gefragt — ein zweiter Lauf endet mit `null`, statt
 * zweimal zu speichern und zweimal zu senden.
 */

import type { ContactSharePayload } from "@/app/auth/share";
import { saveContact, isNonceUsed, markNonceUsed, type StoredContact } from "@/app/auth/contacts";
import { normalizeAlId, type UserIdentity } from "@/app/auth/identity";
import { provenAccountAnchor } from "@/app/lib/account-key-cert";
import { ensureContactChat } from "@/app/lib/contact-link";
import { sendSymPairing, learnPairedSignalBundle } from "@/app/lib/contact-pairing";
import { setContactStatus } from "@/app/lib/chats";

export interface AcceptedContact {
  contact: StoredContact;
  /** Das Sym-Pairing zur Gegenseite — `false` heißt: Zustellung endgültig gescheitert. */
  pairing: Promise<boolean>;
}

export async function acceptContactPayload(
  identity: UserIdentity | null,
  p: ContactSharePayload,
): Promise<AcceptedContact | null> {
  if (isNonceUsed(p.n)) return null;
  markNonceUsed(p.n);
  // 2786e/2943: eine AL-ID aus einem Code nur in der Form, die eine AL-ID hat.
  const alId = normalizeAlId(p.al_id);
  const contact: StoredContact = {
    deviceId: p.deviceId,
    displayName: p.displayName,
    publicKeyJwk: p.publicKeyJwk,
    addedAt: new Date().toISOString(),
    ...(alId ? { alId } : {}),
    // 635/1559: nur den BEWIESENEN Konto-Schlüssel binden.
    ...(await provenAccountAnchor(p)),
  };
  saveContact(contact);
  setContactStatus(p.deviceId, "mutual");
  // Chat + Pair-Room — sonst ist der Einlöser unerreichbar: die Start-Verbindungen
  // speisen sich aus der Chat-Liste, nie aus den Kontakten.
  if (identity) ensureContactChat(identity.deviceId, contact);
  // 454k: die geprüfte Signal-Linie sofort aus dem Code lernen.
  void learnPairedSignalBundle(p);
  // 366x: der Handshake sealt unseren Namen mit dem Schlüssel der Gegenseite.
  const pairing = sendSymPairing(identity, p.deviceId, p.publicKeyJwk).catch(() => false);
  return { contact, pairing };
}
