/**
 * Das Spenden-Konto (1349g).
 *
 * Stand bis dahin modul-privat im Geld-Bildschirm. Herausgezogen, weil jetzt ein
 * zweiter Ort dieselben Werte braucht: der Scanner. Er soll auf unseren EIGENEN
 * Spenden-Code nicht „Überweisung an DE78…" sagen, sondern „Spende an
 * Aregoland" — er weiß es, also sagt er es (**P14**). Ohne diese Datei müsste
 * er dafür den ganzen Geld-Bildschirm laden.
 *
 * Bewusst getrennt von `epc-code.ts`: dort steht das FORMAT (was eine Bank-App
 * lesen kann), hier stehen die WERTE (unser Konto). Wer beides vermischt, kann
 * das Format nicht mehr anfassen, ohne über Produktdaten zu stolpern.
 *
 * 3642v: the account lives in the core (card 9, `core/src/cards/money/mod.rs`,
 * read model `donation`) — the platforms must show and encode the same one.
 * The two strings stay here as plain values (a string cannot fill itself
 * lazily from the core); `vectors/money.json` records them and
 * `core/tests/vectors_money.rs` holds the core's account to the same.
 */

/** Spenden-Konto. Echte IBAN — eine Überweisung dorthin kommt an. */
export const DONATION_IBAN = "DE78 2004 1177 0757 9634 00";

/**
 * Empfänger-Name im Überweisungs-QR (EPC-Pflichtfeld). Muss der KONTOINHABER
 * sein, nicht der Projektname: Banken vergleichen den Namen seit Oktober 2025
 * mit dem echten Kontoinhaber und warnen den Spender bei Abweichung
 * („Name stimmt nicht überein"). Für die Zustellung zählt allein die IBAN.
 */
export const DONATION_RECIPIENT = "Aras Wilkat";
