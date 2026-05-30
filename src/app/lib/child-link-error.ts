// Gemeinsame Abbildung der `/child-link`-Server-Fehler auf de-Meldungen.
// Genutzt von QRCodeScreen (allgemeiner Scanner) und FamilyTab (Eltern-Scan).
// Seit dem Signatur-Gate (Aufgabe 281) kann der Server die Verknüpfung mit
// verschiedenen Codes ablehnen; ein Fehlschlag darf nie als Erfolg erscheinen
// (Aufgabe 316c, Befund Audit 99/3.2).

type Translate = (key: string, opts?: Record<string, unknown>) => string;

export function childLinkErrorMessage(t: Translate, status: number, code: string): string {
  switch (code) {
    case 'max_parents':
      return t('qrScreen.childLinkErrMaxParents');
    case 'timestamp_expired':
      return t('qrScreen.childLinkErrTimestamp');
    case 'invalid_signature':
    case 'key_id_mismatch':
    case 'key_anchor_mismatch':
      return t('qrScreen.childLinkErrSignature');
    default:
      return t('qrScreen.childLinkErrGeneric', { status });
  }
}
