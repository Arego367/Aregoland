// Gemeinsame Abbildung der `/child-link`-Server-Fehler auf de-Meldungen.
// Seit dem Signatur-Gate (Aufgabe 281) kann der Server die Verknüpfung mit
// verschiedenen Codes ablehnen; ein Fehlschlag darf nie als Erfolg erscheinen
// (Aufgabe 316c, Befund Audit 99/3.2).
//
// 1353d: Gelesen werden diese Meldungen jetzt auf dem VERWALTER-Gerät — dort
// läuft der Aufruf, seit die Bestätigung des Verwalters das Tor ist. Das Kind
// sieht statt eines Fehlers den Stand seiner wartenden Bitte
// (`settings.fskParentRequestPending` und Nachbarn).

type Translate = (key: string, opts?: Record<string, unknown>) => string;

export function childLinkErrorMessage(t: Translate, status: number, code: string): string {
  switch (code) {
    case 'max_parents':
      return t('qrScreen.childLinkErrMaxParents');
    case 'timestamp_expired':
      return t('qrScreen.childLinkErrTimestamp');
    // 1357p: Sieht aus wie sein Nachbar, ist aber etwas ganz anderes. Der Server
    // misst hier NICHT das Alter der Bitte, sondern wie weit die Uhr DIESES
    // Geräts danebengeht (`Math.abs(Date.now() - guardian_timestamp) > 5 Min`,
    // `server.js`) — der Zeitstempel entsteht ja erst beim Bestätigen. Solange
    // beide Fälle denselben Text trugen, las ein Verwalter mit falscher Uhr, seine
    // Bitte sei einen Tag alt, und solle ein neues Kind-Scannen veranlassen: ein
    // Rat, der im Kreis führt (neuer Code, gleiche Uhr, gleiche Meldung). Der
    // Grund gehört dorthin, wo es nicht ging, und er muss sagen, wer ihn auflösen
    // kann (**P14**) — hier der Mensch selbst.
    //
    // Anders als die Nachbarn ist dieser Fall NICHT endgültig: die Bitte bleibt
    // stehen (`confirmChildLinkRequest` räumt sie nicht weg), nach dem Stellen
    // der Uhr trägt dieselbe Bestätigung.
    case 'guardian_timestamp_expired':
      return t('qrScreen.childLinkErrGuardianClock');
    case 'invalid_signature':
    case 'invalid_guardian_signature':
    case 'key_id_mismatch':
    case 'key_anchor_mismatch':
      return t('qrScreen.childLinkErrSignature');
    // 1353d: Kommt nur, wenn ein Alt-Client ohne Verwalter-Unterschrift anfragt.
    case 'guardian_confirmation_required':
      return t('qrScreen.childLinkErrGuardianRequired');
    // 1353c: Das FSK-18-Tor, jetzt am Server statt nur in der Oberfläche.
    case 'child_is_adult':
      return t('qrScreen.childLinkErrChildIsAdult');
    // 1353j: Die Verknüpfung wurde zwischendurch gelöst — die Bitte ist verbraucht.
    case 'link_request_spent':
      return t('qrScreen.childLinkErrSpent');
    // 1357i: Eine Bitte aus der Zeit VOR dem Einmal-Teil (1357). Sie liegt beim
    // Verwalter noch bis zu 24 h in der Liste, trägt aber kein `link_ticket` —
    // der Server weist sie ab, und zwar endgültig. Ohne diesen Fall las der
    // Verwalter „Bitte versuche es noch einmal" (der `default:` unten) unter
    // einem Knopf, der nie mehr klappen kann (**P14**).
    case 'link_ticket_required':
      return t('qrScreen.childLinkErrTicketRequired');
    default:
      return t('qrScreen.childLinkErrGeneric', { status });
  }
}
