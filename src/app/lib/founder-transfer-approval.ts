/**
 * Die Freigabe unter einer Gründer-Übertragung — von UNS unterschrieben,
 * auf dem Gerät geprüft (Deckblatt 1617 Schritt S, Card 6.119).
 *
 * DER BEFUND (Prüfer, 1617p): Die Übergabe-Urkunde trug nur die Unterschrift des
 * ABGEBENDEN Gründers. Der Empfänger prüfte dessen Konto-Kette und übernahm —
 * unsere Freigabe kam in dieser Kette nicht vor. Der Gründer konnte den Wechsel
 * damit auf den Geräten aller Mitglieder durchsetzen, auch nachdem wir seinen
 * Antrag ABGELEHNT hatten. Was den Weg zuhielt, war die fehlende Schaltfläche,
 * und ein Schalter ist kein Schutz (**S12**).
 *
 * DIE REGEL SEITHER: Ein `founderId`-Wechsel wirkt auf einem fremden Gerät nur,
 * wenn die Urkunde eine gültige Freigabe von uns trägt.
 *
 * ── Warum der Schlüssel HIER steht und nicht am Netz ────────────────────────
 *
 * Holte das Gerät ihn beim Prüfen vom Server, könnte derselbe Server, der die
 * Freigabe erteilt, auch den Schlüssel tauschen — das Gerät prüfte uns dann
 * gegen uns, und der ganze Nachweis wäre eine Schleife. Mit der App ausgeliefert
 * ist er über Open Source (**R9**) und den nachbaubaren Bau (**S8**) für jeden
 * nachprüfbar: wer wissen will, wogegen sein Gerät prüft, liest diese Datei.
 *
 * ── Was passiert, wenn der Schlüssel gewechselt werden muss ─────────────────
 *
 * Er wandert mit einer App-Fassung, nicht über das Netz. Ein Wechsel heißt
 * darum: neue Fassung ausliefern, und für die Übergangszeit prüft das Gerät
 * gegen BEIDE Schlüssel — deshalb ist es eine LISTE und kein einzelner Wert.
 * Ein Gerät, das die neue Fassung noch nicht hat, verwirft sonst jede frische
 * Freigabe, ohne dass jemandem etwas gesagt wird (**P16**). Wer einen Schlüssel
 * herausnimmt, nimmt damit alle Übertragungen mit, die unter ihm freigegeben
 * wurden und noch nicht überall angekommen sind.
 *
 * ── Die Grenze, damit niemand mehr hineinliest ──────────────────────────────
 *
 * Die Freigabe sagt: „wir haben genau diesen Wechsel freigegeben". Sie sagt
 * NICHT, dass der Abgebende wirklich der Gründer war — das prüft die
 * Konto-Kette der Urkunde selbst (`verifyFounderTransfer`), und beide zusammen
 * sind der Nachweis. Einzeln ist keins von beiden einer.
 */

import { queryCard, CoreCard } from "@/app/lib/core/app-core";

// 3995b: the canonical form and the check live in the core's account card
// (part `founder`, start module, `core/src/cards/account/founder.rs`). The
// web hands its shipped list over; the core carries the same list for the
// native apps (`FOUNDER_TRANSFER_APPROVAL_KEYS` there; the vectors hold both
// lists equal).

function ask<T>(question: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.Account, { founder: question });
}

/** A value as JSON text across the border; `undefined` stays absent. */
function wire(v: unknown): string | undefined {
  return v === undefined ? undefined : JSON.stringify(v);
}

/** Öffentlicher Teil des Server-Signier-Schlüssels. ECDSA P-256, wie überall. */
export interface ApprovalPublicKey {
  kty: 'EC';
  crv: 'P-256';
  x: string;
  y: string;
}

/**
 * Die Schlüssel, gegen die geprüft wird. Eine LISTE, damit ein Wechsel möglich
 * ist, ohne alle laufenden Übertragungen zu verwerfen (siehe Kopf).
 *
 * 2650z/2983: the key of 09.09.2026 could be read by root agents until
 * 29.09.2026, so it was replaced in three parts: (1) a release knew both;
 * (2) since 10.10.2026 the server signs with the new one (2983e); (3) this
 * release drops the old one (2983f). The one left was made 01.10.2026 on the
 * app server; the private part never left it.
 */
export const FOUNDER_TRANSFER_APPROVAL_KEYS: readonly ApprovalPublicKey[] = [
  {
    kty: 'EC',
    crv: 'P-256',
    x: '92AchYQqLyIXaSFIpgqPc6p3SJf5V8mjD3b5w9MQh6w',
    y: 'r5VZi1G3135ZDKKdfTApaRGHuL1woBnkz-ATfHyY-dw',
  },
];

export interface FounderTransferApproval {
  v: number;
  request_id: number;
  space_id: string;
  old_founder_id: string;
  new_founder_id: string;
  approved_at: string;
  signature: string;
}

/**
 * Kanonische Zeichenkette der Freigabe. **Wortgleich mit
 * `signaling-server/transfer-approval.js`** — laufen die beiden auseinander,
 * verwirft jedes Gerät jede echte Freigabe, und niemand sieht warum. Die
 * Reihenfolge der Felder ist Teil der Zusicherung.
 */
export function approvalCanonical(a: {
  request_id: number | string;
  space_id: string;
  old_founder_id: string;
  new_founder_id: string;
  approved_at: string;
}): string {
  return ask<string>({ q: "canonical", a: wire(a) });
}

/**
 * Prüft die Freigabe gegen die Urkunde, auf die sie sich beruft.
 *
 * Beide Richtungen sind nötig: die Unterschrift muss aufgehen UND die
 * genannten Kennungen müssen die der Urkunde sein. Ohne den zweiten Teil ließe
 * sich eine echte Freigabe für Haus A an eine Urkunde für Haus B kleben — die
 * Unterschrift ginge auf, weil sie über den Freigabe-String läuft und nicht
 * über die Urkunde.
 *
 * `keys` ist injizierbar, damit Prüfläufe mit einem eigenen Paar messen können,
 * ohne den echten Schlüssel zu brauchen. In der App ruft niemand mit Argument.
 */
export async function verifyFounderTransferApproval(
  approval: FounderTransferApproval | undefined | null,
  urkunde: { space_id: string; old_founder_id: string; new_founder_id: string },
  keys: readonly ApprovalPublicKey[] = FOUNDER_TRANSFER_APPROVAL_KEYS,
): Promise<boolean> {
  if (!approval || typeof approval !== 'object') return false;
  return ask<boolean>({ q: "approval", approval: wire(approval), urkunde: wire(urkunde), keys: wire(keys) });
}
