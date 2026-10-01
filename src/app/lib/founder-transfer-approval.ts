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
 * Erzeugt am 09.09.2026 auf dem App-Server; der private Teil hat die Maschine
 * nie verlassen.
 */
export const FOUNDER_TRANSFER_APPROVAL_KEYS: readonly ApprovalPublicKey[] = [
  {
    kty: 'EC',
    crv: 'P-256',
    x: 'hQrF-RYj1GneozMJRjebV8nO1Pemmp6KGhOjGRAIZts',
    y: 'QL7Ob_Blx-XgdxC9RGHPo-d3ntdcgTUxSmn19HpY4Do',
  },
  // 2650z: the NEW key, made 01.10.2026 on the app server (the private part
  // never left it). The old one above could be read by root agents until
  // 29.09.2026, so it is replaced in three parts: (1) this release knows both;
  // (2) once it is on the devices, the server signs with the new one; (3) a
  // later release drops the old one.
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
  return [
    'space-founder-transfer-approval',
    a.request_id, a.space_id, a.old_founder_id, a.new_founder_id, a.approved_at,
  ].join('|');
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
  if (typeof approval.signature !== 'string' || !approval.signature) return false;
  if (typeof approval.approved_at !== 'string' || !approval.approved_at) return false;
  if (typeof approval.request_id !== 'number' && typeof approval.request_id !== 'string') return false;
  // Die Freigabe muss von GENAU diesem Wechsel handeln.
  if (approval.space_id !== urkunde.space_id) return false;
  if (approval.old_founder_id !== urkunde.old_founder_id) return false;
  if (approval.new_founder_id !== urkunde.new_founder_id) return false;

  const daten = new TextEncoder().encode(approvalCanonical(approval));
  // Dieselbe Form wie `verifyData` in `auth/crypto.ts` (**A13**) — und OHNE
  // Typ-Annotation: `Uint8Array.from` liefert einen frischen `ArrayBuffer`, eine
  // Annotation `: Uint8Array` verallgemeinerte ihn zu `ArrayBufferLike`, und
  // WebCrypto nimmt den nicht.
  const sig = (() => {
    try { return Uint8Array.from(atob(approval.signature), (c) => c.charCodeAt(0)); }
    catch { return null; }
  })();
  if (!sig) return false;

  for (const jwk of keys) {
    try {
      const key = await crypto.subtle.importKey(
        'jwk', { ...jwk, ext: true, key_ops: ['verify'] } as JsonWebKey,
        { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'],
      );
      if (await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, sig, daten)) return true;
    } catch { /* nächster Schlüssel */ }
  }
  return false;
}
