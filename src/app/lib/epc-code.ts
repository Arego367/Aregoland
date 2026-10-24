/**
 * EPC-QR / GiroCode — der Überweisungs-Code, den Banking-Apps lesen (1349g).
 *
 * Das ist einer von zwei eigenen Codes, die **absichtlich** außerhalb des
 * Aregoland-Typ-Stempel-Systems (`arego-code.ts`) stehen: ein GiroCode muss die
 * Form haben, die eine fremde Bank-App erwartet, sonst kann sie ihn nicht lesen.
 * Ein `AG1`-Präfix davor wäre das Gegenteil von **A13** — Standards übernehmen,
 * nicht neu erfinden. **Das Format bleibt darum unangetastet; der Scanner lernt
 * ihn, nicht umgekehrt.**
 *
 * Bis 1349g gab es nur den Bauteil, und der lag modul-privat im Geld-Bildschirm.
 * Der eigene Scanner zeigte auf den eigenen Code darum „Gescannter Inhalt" plus
 * elf Zeilen Roh-Text (Befund des Testers, 1349d). Jetzt liegen Bauen und Lesen
 * an EINER Stelle — wer das Wire-Format anfasst, sieht beide Seiten zugleich.
 *
 * Aufbau (Version 002, SCT): elf Zeilen, mit `\n` verbunden, feste Reihenfolge.
 *
 * ```
 *  1  BCD          Service-Tag (fest)
 *  2  002          Version
 *  3  1            Zeichensatz (1 = UTF-8)
 *  4  SCT          SEPA Credit Transfer
 *  5  <BIC>        optional, bei uns leer
 *  6  <Empfänger>  Name des Kontoinhabers
 *  7  <IBAN>       ohne Leerzeichen
 *  8  <Betrag>     z.B. `EUR12.34`, bei uns leer (der Spender setzt ihn selbst)
 *  9  <Zweck-Code> optional, bei uns leer
 * 10  <Referenz>   optional, bei uns leer
 * 11  <Zweck>      Verwendungszweck im Klartext
 * ```
 *
 * Zeile 12 (Anmerkung) lässt der Standard zu; wir erzeugen sie nicht, der Leser
 * verträgt sie aber — ein fremder Code darf mehr Zeilen haben als unserer.
 */

// 3642v: building, reading and the own-account check run in the core (card 9,
// `core/src/cards/money/epc.rs`) — the code's exact bytes are what every
// platform must agree on. This file keeps the type and the reasons.
import { moneyAsk, textArg } from "@/app/lib/money-core";

/** Was in einem gelesenen GiroCode steht. Alles außer IBAN kann leer sein. */
export interface EpcTransfer {
  /** Name des Kontoinhabers (EPC-Pflichtfeld, kann in der Praxis leer sein). */
  recipient: string;
  /** IBAN ohne Leerzeichen, immer in Großbuchstaben. */
  iban: string;
  /** BIC, oder leer. */
  bic: string;
  /**
   * Betrag als Rohtext, so wie er im Code steht (`EUR12.34`), oder leer.
   * Bewusst NICHT in eine Zahl umgerechnet: wir zeigen ihn nur an, und eine
   * eigene Rechnung könnte bei einem fremden Code danebenliegen.
   */
  amount: string;
  /** Verwendungszweck im Klartext, oder leer. */
  purpose: string;
}

/**
 * Baut den Überweisungs-Text. Betrag bleibt leer: der Spender setzt selbst, was
 * er geben möchte. Der Verwendungszweck ist ein fester, neutraler Text ohne
 * Personenbezug (siehe Kopf von `MoneyScreen.tsx`).
 */
export function buildEpcPayload(recipient: string, iban: string, purpose: string): string {
  // Elf Zeilen (Kopf oben), IBAN ohne Leerzeichen; `iban` ohne `replace`
  // (kein String) wirft wie zuvor.
  return JSON.parse(
    moneyAsk<string>("epc", { q: "build", recipient: textArg(recipient), iban: textArg(iban), purpose: textArg(purpose) }),
  ) as string;
}

/**
 * Liest einen Überweisungs-Text, oder `null`, wenn es keiner ist.
 *
 * **Streng am Kopf, nachsichtig am Rest.** Erkannt wird nur, was `BCD` in Zeile 1
 * und `SCT` oder `INST` in Zeile 4 trägt und eine IBAN-förmige Zeile 7 hat — daran hängt, ob
 * wir eine Überweisungs-Karte aufmachen, und ein Fehlalarm wäre hier besonders
 * unangenehm. Alles danach nehmen wir, wie es kommt: ein fremder Code darf einen
 * Betrag, eine Referenz und eine zwölfte Zeile tragen, die unserer nie hat.
 *
 * Die IBAN wird nur auf ihre **Form** geprüft (zwei Buchstaben, zwei Ziffern,
 * dann bis zu 30 Zeichen) — die Prüfziffer rechnen wir NICHT nach. Das ist
 * Absicht: wir lösen keine Überweisung aus, wir zeigen an, was auf dem Code
 * steht. Eine eigene Rechnung könnte danebenliegen und einen gültigen Code als
 * ungültig abweisen; die Bank-App des Menschen prüft ihn ohnehin selbst.
 */
export function parseEpcPayload(raw: string): EpcTransfer | null {
  // 2948b: `INST` (SEPA-Echtzeitüberweisung) ist im selben Standard ein
  // gültiger Kopf — ein fremder GiroCode darf ihn tragen. Wir lesen beide.
  // Kein String: kein Überweisungs-Code (der Kern bekommt `null`).
  return JSON.parse(
    moneyAsk<string>("epc", { q: "parse", raw: typeof raw === "string" ? JSON.stringify(raw) : null }),
  ) as EpcTransfer | null;
}

/**
 * Ist das unser eigenes Spenden-Konto?
 *
 * Der Scanner sagt damit „das ist unser Spenden-Code" statt „irgendeine
 * Überweisung" — er weiß es, also sagt er es. Verglichen wird die IBAN, nicht
 * der Name: der Name kann sich ändern, das Konto bleibt.
 */
export function isOwnDonationIban(iban: string, donationIban: string): boolean {
  return moneyAsk<boolean>("epc", { q: "ownIban", iban: textArg(iban), donationIban: textArg(donationIban) });
}
