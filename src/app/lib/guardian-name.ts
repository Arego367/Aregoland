import { resolveKnownSenderName, resolveKnownShareableName } from "@/app/lib/app-helpers";
import type { ShareableName } from "@/app/lib/shareable-name";
import { findContactByDevice } from "@/app/lib/contact-device-rosters";

/**
 * Anzeigename des Verwalters, der gesetzt hat — oder `null`, wenn das Gerät
 * niemanden namentlich kennt. Nie die rohe Kennung (439k): `resolveKnownSenderName`
 * liefert dann von sich aus `null`.
 *
 * Drei Anläufe, weil die Kennung im Merker die des SENDENDEN Geräts ist:
 *  1. direkt — der Regelfall (das Verwalter-Gerät steht als Kontakt).
 *  2. über die Geräte-Liste des Kontakts: hat der Verwalter mehrere Geräte und
 *     schickt vom Zweitgerät, kennt das Kind nur sein Erstgerät als Kontakt.
 *  3. gibt es genau EINEN Verwalter, war er es ohnehin — dann sein Name, egal
 *     von welchem seiner Geräte der Auftrag kam.
 *
 * Exportiert, weil die flüchtigen Hinweise beim Kind (`use-child-actions.ts`)
 * dieselbe Frage stellen: dort steht der Name statt des Rollenworts im Satz.
 *
 * Steht in einer reinen `.ts`-Datei und nicht beim Hook `use-guardian-lock.ts`:
 * `lib/device-hold.ts` braucht dieselbe Frage, und über `auth/identity.ts`
 * reicht ein Import von dort bis in die Prüfstände der Leitung (Anruf, Zustellung),
 * die `lib`-Module auf einer leeren Seite ohne React-Vorspann laden. Ein Hook
 * zieht `i18n/react.tsx` nach — dann bricht das React-Plugin dort ab.
 */
export function guardianName(setterId: string | null, guardians: string[]): string | null {
  return guardianNameVia(resolveKnownSenderName, setterId, guardians);
}

/**
 * Dieselbe Frage für einen Namen, der das Gerät VERLÄSST — ohne meinen lokalen
 * Spitznamen (0.1.60, 0.84). Die Anzeige-Fassung oben stellt ihn vorn hin; in
 * einer Nutzlast verriete er, wie ich den Verwalter bei mir nenne, und
 * `contact-notes.ts` sagt „rein lokal gilt pro Gerät".
 */
export function guardianShareableName(setterId: string | null, guardians: string[]): ShareableName | null {
  return guardianNameVia(resolveKnownShareableName, setterId, guardians);
}

/** Die drei Anläufe stehen EINMAL — beide Fassungen unterscheiden sich nur in der Kaskade. */
function guardianNameVia<N extends string>(
  resolve: (deviceId: string) => N | null,
  setterId: string | null,
  guardians: string[],
): N | null {
  if (setterId) {
    const direct = resolve(setterId);
    if (direct) return direct;
    const owner = findContactByDevice(setterId);
    if (owner) {
      const viaOwner = resolve(owner);
      if (viaOwner) return viaOwner;
    }
  }
  return guardians.length === 1 ? resolve(guardians[0]) : null;
}
