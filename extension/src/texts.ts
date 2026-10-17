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
  unpairedHint: "Verbinde die Erweiterung mit deinem Handy: In Aregoland unter Einstellungen › Geräte › Gerät verbinden.",
  pinLabel: "PIN",
  pinUnlock: "Entsperren",
  pinWrong: "Falsche PIN.",
  pinWait: "Zu viele Versuche. Versuch es in {s} Sekunden noch einmal.",
  pinTooShort: "Mindestens 6 Ziffern.",
  quickUnlock: "Mit Windows Hello oder Touch ID entsperren",
  quickUnavailable: "Windows Hello oder Touch ID gibt es in diesem Browser nicht. Entsperren geht mit deiner PIN.",
  lock: "Sperren",
  forgotPin: "PIN vergessen? Entferne die Erweiterung in Aregoland unter Geräte und verbinde sie neu. Dein Tresor bleibt auf deinen anderen Geräten.",
} as const;

export function fill(text: string, values: Record<string, string | number>): string {
  return text.replace(/\{(\w+)\}/g, (_, k: string) => String(values[k] ?? ""));
}
