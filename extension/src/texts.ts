/**
 * The extension's German interface texts (597au). New texts are German only
 * (the maintenance loop translates); the extension has no language switch of
 * its own yet, so they live here and not in the app's de.json.
 */
export const TEXTS = {
  name: "Aregoland",
  stateUnpaired: "Nicht verbunden",
  stateLocked: "Gesperrt",
  stateUnlocked: "Entsperrt",
  badgeUnpaired: "Aregoland: nicht verbunden",
  badgeLocked: "Aregoland: gesperrt",
  badgeUnlocked: "Aregoland: entsperrt",
  pinLabel: "PIN",
  pinUnlock: "Entsperren",
  pinWrong: "Falsche PIN.",
  pinWait: "Zu viele Versuche. Versuch es in {s} Sekunden noch einmal.",
  pinTooShort: "Mindestens 6 Ziffern.",
  quickUnlock: "Mit Windows Hello oder Touch ID entsperren",
  quickUnavailable: "Windows Hello oder Touch ID gibt es in diesem Browser nicht. Entsperren geht mit deiner PIN.",
  lock: "Sperren",
  pairTitle: "Mit Aregoland verbinden",
  pairStep1: "Öffne Aregoland auf deinem Handy: Wolke › Geräte › Gerät verbinden, und scanne diesen Code.",
  pairCodeAsText: "Kein Scanner zur Hand? „Code einfügen statt scannen“ nimmt auch diesen Text:",
  pairCopy: "Code kopieren",
  pairCopied: "Kopiert",
  pairStep2: "Dein Handy zeigt jetzt einen Code. Tipp ihn hier ein:",
  pairCodeLabel: "Code vom Handy",
  pairCodeSubmit: "Weiter",
  pairCodeWrong: "Der Code passt nicht. Schau noch einmal aufs Handy.",
  pairWaiting: "Warte auf dein Handy …",
  pinSetTitle: "PIN für die Erweiterung",
  pinSetHint: "Mit dieser PIN entsperrst du die Erweiterung an diesem PC. Mindestens 6 Ziffern.",
  pinSetLabel: "Neue PIN",
  pinSetRepeat: "PIN wiederholen",
  pinSetMismatch: "Die beiden PINs sind nicht gleich.",
  pinSetSubmit: "PIN festlegen",
  quickOffer: "Windows Hello oder Touch ID einrichten",
  quickOn: "Windows Hello / Touch ID ist eingerichtet.",
  unlockedCount: "{n} Einträge aus deinem Tresor",
  unlockedCountOne: "1 Eintrag aus deinem Tresor",
  unlockedWaiting: "Warte auf deine Geräte … Sobald eines online ist, kommt dein Tresor.",
  removedTitle: "Diese Erweiterung wurde in Aregoland entfernt.",
  removedHint: "Sie bekommt keinen neuen Stand mehr. Lösch, was sie noch hat, und verbinde sie neu, wenn du sie wieder nutzen willst.",
  removedWipe: "Alles in der Erweiterung löschen",
  forgotPin: "PIN vergessen? Entferne die Erweiterung in Aregoland unter Wolke › Geräte und verbinde sie neu. Dein Tresor bleibt auf deinen anderen Geräten.",
} as const;

export function fill(text: string, values: Record<string, string | number>): string {
  return text.replace(/\{(\w+)\}/g, (_, k: string) => String(values[k] ?? ""));
}
