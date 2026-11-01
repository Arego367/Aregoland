// Gemeinsame Abbildung der `/child-link`-Server-Fehler auf de-Meldungen.
// Seit dem Signatur-Gate (Aufgabe 281) kann der Server die Verknüpfung mit
// verschiedenen Codes ablehnen; ein Fehlschlag darf nie als Erfolg erscheinen
// (Aufgabe 316c, Befund Audit 99/3.2).
//
// 1353d: Gelesen werden diese Meldungen jetzt auf dem VERWALTER-Gerät — dort
// läuft der Aufruf, seit die Bestätigung des Verwalters das Tor ist. Das Kind
// sieht statt eines Fehlers den Stand seiner wartenden Bitte
// (`settings.fskParentRequestPending` und Nachbarn).

import { queryCard, CoreCard } from '@/app/lib/core/app-core';

type Translate = (key: string, opts?: Record<string, unknown>) => string;

export function childLinkErrorMessage(t: Translate, status: number, code: string): string {
  // 3900c: which text a code names is the core's (card 2, part `childConsent`).
  const k = queryCard<{ key: string; status: boolean }>(CoreCard.Account, { childConsent: { q: 'errorKey', code: String(code) } });
  return k.status ? t(k.key, { status }) : t(k.key);
}
