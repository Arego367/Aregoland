/**
 * 1301ab — EIN GERÄT TRITT KEINEM KONTO BEI, DESSEN KOPPLER DEN KURZCODE NICHT
 * KENNT.
 *
 * DER BEFUND (1301w/1301y). Ein Gerät im Kopplungs-Schirm nahm den ERSTEN
 * versiegelten Anker an, der ankam — von jedem. Es trat dem darin genannten
 * Konto bei, übernahm das Konto-Geheimnis, und beim Ersatzgerät eines Kindes
 * trug es die mitgeschickten Verwalter als BEZEUGTE Anker ein (834). Einzige
 * Schranke war der öffentliche Schlüssel aus dem QR. Der QR war damit die
 * Berechtigung, und es gewann, wer zuerst scannte: wer den Schirm sah oder
 * fotografierte, holte das neue Gerät in sein eigenes Konto — ein Erwachsener
 * schrieb danach seine Nachrichten dorthin, ein Kind stand unter fremden
 * Verwaltern (**R2**).
 *
 * DIE BAUFORM ist Code A vom Nest (`nest-pairing.ts`), vom CEO für JEDE
 * Geräte-Kopplung festgelegt (1301ab): der Koppler legt einen Kurzcode in den
 * versiegelten Anker und ZEIGT ihn; der Mensch tippt ihn am neuen Gerät; beigetreten
 * wird nur, wenn er übereinstimmt. Wer nur den QR gesehen hat, kennt den Code
 * nicht — den gibt es allein auf dem Schirm des echten Kopplers.
 *
 * DAS RENNEN WIRD NICHT GEWONNEN, SONDERN AUFGELÖST. Bis hierher entschied der
 * erste Anker; ein Angreifer musste nur schneller sein, und der echte Anker
 * danach wurde verworfen. Jetzt SAMMELT das Gerät die Anker (`AnchorInbox`) und
 * wählt den, dessen Code der Mensch tippt. Ein zuerst eingetroffener fremder
 * Anker verdrängt den echten also nicht mehr.
 *
 * KEIN WEICHER ÜBERGANG, und das ist die Umkehrung von 1301u (dort ein enges
 * Loch und ein falsches „gescheitert" als teurere Folge). Hier ist die Folge ein
 * fremdes Konto. Ein Anker OHNE Code — ein Koppler auf altem Stand — wird nie
 * angenommen; der sichere Zustand bleibt stehen (**P16**), und am Schirm steht,
 * warum und wer es auflöst: das andere Gerät muss erst aktualisiert werden
 * (**P14**).
 *
 * WAS DER DECKEL SOLL. Ein Angreifer kann Anker mit beliebigen Codes
 * hinterherschicken, in der Hoffnung, einer passe auf das, was der Mensch tippt.
 * Bei 32^6 ≈ 1,07 Mrd. Codes und höchstens `MAX_COLLECTED_ANCHORS` gesammelten
 * Ankern liegt die Trefferwahrscheinlichkeit unter 1 zu 60 Mio. Füllt er den
 * Speicher vorab, fällt der ÄLTESTE heraus — ein echter Anker kann dann
 * verdrängt werden, und die Kopplung scheitert. Das ist ein Ärgernis, keine
 * Übernahme; der Mensch koppelt erneut.
 */

/** Dasselbe Alphabet wie Code A beim Nest: ohne 0/O, 1/I — am Schirm gut abzutippen. */
export const PAIR_CODE_CHARSET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const PAIR_CODE_LENGTH = 6;
/** Für `TextField form="code"` (0.1.37): dasselbe Alphabet als Ausdruck je Zeichen. */
export const PAIR_CODE_CHARSET_RE = /[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]/;
export const MAX_COLLECTED_ANCHORS = 16;
/**
 * Wie lange der Koppler auf die Bestätigung wartet. Bis 1301ab waren es 20 s —
 * genug für Scannen und Beitreten ohne menschlichen Schritt. Jetzt liest der
 * Mensch den Code ab und tippt ihn am anderen Gerät; dafür dieselben 3 Minuten
 * wie beim Nest (Code A, `AddNestCard`). Das Fenster für eine gefälschte
 * Bestätigung wird damit breiter — getragen wird es seit 1301u vom Beweis, nicht
 * mehr von der Kürze (siehe pairing-ack-proof.ts).
 */
export const PAIR_ACK_TIMEOUT_MS = 180_000;

export function newPairCode(): string {
  const buf = new Uint8Array(PAIR_CODE_LENGTH);
  crypto.getRandomValues(buf);
  let out = '';
  // 256 % 32 === 0 — das Modulo verzerrt die Verteilung nicht.
  for (let i = 0; i < PAIR_CODE_LENGTH; i++) out += PAIR_CODE_CHARSET[buf[i] % PAIR_CODE_CHARSET.length];
  return out;
}

/** Was der Mensch tippt, in die Form des Codes: groß, nur Zeichen aus dem Alphabet. */
export function normalizePairCode(input: string): string {
  const up = String(input ?? '').toUpperCase();
  let out = '';
  for (const ch of up) if (PAIR_CODE_CHARSET.includes(ch)) out += ch;
  return out.slice(0, PAIR_CODE_LENGTH);
}

function gleich(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export interface ReceivedAnchor {
  from: string | null;
  eudiHash: string;
  accountSecret: string | null;
  guardianIds: string[];
  ackNonce: string | null;
  /** Der Kurzcode aus dem Anker; `null` bei einem Koppler auf altem Stand. */
  pairCode: string | null;
  /** 2941cq: the account's proof fingerprint record, raw; absent from older senders. */
  proofFp?: unknown;
}

export type AnchorPick =
  | { kind: 'match'; anchor: ReceivedAnchor }
  /** Anker mit Code liegen vor, aber keiner passt zum Getippten. */
  | { kind: 'no-match' }
  /** Nur Anker ohne Code — der Koppler muss erst aktualisiert werden. */
  | { kind: 'only-legacy' }
  | { kind: 'empty' };

export class AnchorInbox {
  private eintraege: ReceivedAnchor[] = [];

  /**
   * Nimmt einen entschlüsselten Anker auf. Bewusst OHNE Ersetzen je Absender:
   * `from` steht im Rahmen, und wer ihn fälschen kann, räumte sonst den echten
   * Anker ab. Ein wiederholter Versand trägt ohnehin einen neuen Code — der alte
   * bleibt liegen und stört nicht; den Speicher hält der Deckel.
   */
  add(anchor: ReceivedAnchor): void {
    this.eintraege.push(anchor);
    if (this.eintraege.length > MAX_COLLECTED_ANCHORS) this.eintraege.splice(0, this.eintraege.length - MAX_COLLECTED_ANCHORS);
  }

  get size(): number { return this.eintraege.length; }
  get hasCoded(): boolean { return this.eintraege.some((e) => !!e.pairCode); }
  /** Mindestens ein Anker ohne Code liegt vor — auch neben Ankern mit Code (die können von einem Fremden sein). */
  get hasLegacy(): boolean { return this.eintraege.some((e) => !e.pairCode); }
  get onlyLegacy(): boolean { return this.eintraege.length > 0 && !this.hasCoded; }
  clear(): void { this.eintraege = []; }

  pick(typed: string): AnchorPick {
    if (this.eintraege.length === 0) return { kind: 'empty' };
    if (!this.hasCoded) return { kind: 'only-legacy' };
    const code = normalizePairCode(typed);
    if (code.length !== PAIR_CODE_LENGTH) return { kind: 'no-match' };
    // Vom neuesten zum ältesten: kommt derselbe Code doppelt (ein wiederholter
    // Versand desselben Kopplers), gilt der jüngste Anker.
    for (let i = this.eintraege.length - 1; i >= 0; i--) {
      const e = this.eintraege[i];
      if (e.pairCode && gleich(e.pairCode, code)) return { kind: 'match', anchor: e };
    }
    return { kind: 'no-match' };
  }
}
