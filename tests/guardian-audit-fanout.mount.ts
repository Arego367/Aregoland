/**
 * Test-Helfer zu `guardian-audit-fanout.spec.ts` (Deckblatt 1375o).
 *
 * Fährt die ECHTE Absender-Seite: `noteGuardianAction` aus
 * `@/app/lib/guardian-audit-notify`, und liest danach die echte Hold-und-Pull-
 * Outbox (`loadGuardianDeliveries`). Gezählt wird, an WIE VIELE Geräte des
 * Kindes die Verlaufs-Notiz wirklich geht.
 *
 * WARUM ES DIESEN LAUF GIBT (gemessen vom Tester in 1375o): Bis dahin ging die
 * Notiz an genau EINE Kennung — die, mit der die Handlung aufgerufen wurde.
 * Meistens fiel das nicht auf: Das angesprochene Gerät schreibt den Eintrag, und
 * der Topf-Abgleich trägt ihn zu den Geschwistern. Einmal fällt es sehr wohl
 * auf, und ausgerechnet beim wichtigsten Eintrag — der Konto-Anker wird über
 * „Gerät meines Kindes ersetzen" mit der Kennung des VERLORENEN Handys geholt.
 * Die Notiz ging an ein Gerät, das nie wieder online geht.
 *
 * Ein reiner Blick auf den Code hätte das nicht gezeigt: Der Aufruf sah an allen
 * drei Stellen richtig aus, es fehlte nur ein Argument mit Vorgabewert.
 */
import { noteGuardianAction } from '@/app/lib/guardian-audit-notify';
import { loadGuardianDeliveries } from '@/app/lib/guardian-delivery-outbox';

/** Der Verwalter, der handelt. */
export const VERWALTER = 'verwalter-1375o';
/** Das Kind — zwei Geräte, EIN Mensch (gleiche `group_id`). */
export const KIND_A = 'kind-1375o-geraet-a';
export const KIND_B = 'kind-1375o-geraet-b';
/** Ein Kind mit nur einem Gerät — der Rückfall muss auch dort tragen. */
export const KIND_SOLO = 'kind-1375o-solo';

const KEYS = ['aregoland_linked_children', 'aregoland_pending_guardian_deliveries', 'aregoland_guardian_audit_detail'];

/**
 * Der Verwalter-Speicher, wie ihn `saveLinkedChildrenFromServer` hinterlässt:
 * eine Zeile JE GERÄT, Geräte desselben Menschen über `groupId` verbunden.
 */
export function aufbauen(): void {
  for (const k of KEYS) localStorage.removeItem(k);
  localStorage.setItem(
    'aregoland_linked_children',
    JSON.stringify([
      { childId: KIND_A, groupId: KIND_A, alId: KIND_A, displayName: 'Mia', fsk_stufe: 6 },
      { childId: KIND_B, groupId: KIND_A, alId: KIND_A, displayName: 'Mia', fsk_stufe: 6 },
      { childId: KIND_SOLO, groupId: KIND_SOLO, alId: KIND_SOLO, displayName: 'Ben', fsk_stufe: 6 },
    ]),
  );
}

export interface Ergebnis {
  /** Die Ziel-Kennungen der eingereihten Verlaufs-Notizen, sortiert. */
  ziele: string[];
  /** Wie viele Einträge insgesamt in der Outbox liegen. */
  gesamt: number;
}

/**
 * Ruft die echte Absender-Seite und liest die echte Outbox aus.
 *
 * `signature`/`signedTimestamp` sind Pflicht, sonst schickt `noteGuardianAction`
 * bewusst gar nichts (die Wege mit eigenem Paket). Der Wert der Unterschrift
 * spielt hier keine Rolle — geprüft wird die Zustellung, nicht die Echtheit;
 * dafür gibt es `child-audit-note.spec.ts`.
 */
export function notizSchicken(childId: string, aktion = 'account_anchor_read'): Ergebnis {
  localStorage.removeItem('aregoland_pending_guardian_deliveries');
  noteGuardianAction(
    { deviceId: VERWALTER, publicKeyJwk: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y' } },
    childId,
    'konto',
    aktion,
    { signature: 'test-signatur', signedTimestamp: '2026-08-20T10:00:00.000Z' },
  );
  const alle = loadGuardianDeliveries();
  return {
    ziele: alle
      .filter((i) => (i.message as { type?: string }).type === 'guardian_audit_note')
      .map((i) => i.childId)
      .sort(),
    gesamt: alle.length,
  };
}

/** Zum Vergleich: mit ausdrücklich EINEM Ziel bleibt es bei einem. */
export function notizSchickenMitZiel(childId: string, ziele: string[]): Ergebnis {
  localStorage.removeItem('aregoland_pending_guardian_deliveries');
  noteGuardianAction(
    { deviceId: VERWALTER, publicKeyJwk: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y' } },
    childId,
    'konto',
    'account_anchor_read',
    { signature: 'test-signatur', signedTimestamp: '2026-08-20T10:00:00.000Z', childDeviceIds: ziele },
  );
  const alle = loadGuardianDeliveries();
  return { ziele: alle.map((i) => i.childId).sort(), gesamt: alle.length };
}
