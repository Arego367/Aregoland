// 3260: Rechte der Haus-Wolke aus der Rolle im Haus (Card 6.3 Phase-1-Mapping,
// Karte 10.7). Eine Stelle, damit die Rollen-Abbildung testbar ist
// (tests/space-cloud-guest-read.spec.ts):
//   * founder/admin → lesen + schreiben + alle löschen
//   * andere Rollen (member, custom) → lesen + schreiben
//     (eigene Datei löschen via canDeleteEntry im Tab)
//   * guest → nur lesen (3248g: vorher sah er gar nichts; die Empfänger-Gates
//     lassen ihn lesen). Lesen ist darum KEIN Recht hier — jede Rolle liest.

export interface HouseCloudRights {
  canWrite: boolean;
  canDelete: boolean;
  isFounder: boolean;
}

export function houseCloudRights(role: string): HouseCloudRights {
  return {
    canWrite: role !== "guest",
    canDelete: role === "founder" || role === "admin",
    isFounder: role === "founder",
  };
}
