/**
 * Ein-Klick-Rücksetzung auf die sichersten Schutz-Einstellungen für Kind-Konten
 * (552k — DSA Art. 28 / EU-Kommission-Leitlinie C/2025/5519, Abschnitt 6.3.1.18).
 *
 * Die Leitlinie verlangt, dass Minderjährige ihre Einstellungen mit EINEM Klick auf
 * die sichersten Werte zurücksetzen können. Das deckt den in 6.3.1 definierten
 * Mindestschutz ab: keine Benachrichtigungen (kein Engagement-/Sucht-Sog), nicht
 * öffentlich auffindbar, keine Kontakt-Anfragen und keine Pakete von Unbekannten.
 *
 * Bewusst NICHT angefasst:
 *  - Identität, FSK-Stufe, Sprache, Dunkelmodus — kein Schutz-Setting, sondern
 *    Konto-/UI-Zustand.
 *  - Vom Verwalter gesetzte Werte (Ruhezeiten-Verwalter, genehmigte Kontakte) —
 *    die gehören dem Verwalter, nicht dem Kind.
 *  - Haus-Engagement (Like-/Upvote-Zähler, `room_likes`) — liegt am Verwalter-
 *    Kanal und wird mit dem Haus-Komplettumbau separat behandelt (Aras 552o).
 *
 * Alles Zurückgesetzte ist reversibel: das Kind (oder sein Verwalter) kann jede
 * Einstellung danach jederzeit wieder anpassen. Kontakte, Nachrichten und das Konto
 * bleiben unverändert — dies ist KEIN Lösch- oder Konto-Reset.
 */

import { loadIdentity } from "@/app/auth/identity";
import { isChildAccount } from "@/app/lib/child-lock";
import { setContactRequestPolicy } from "@/app/lib/contact-request-policy";
import { DISCOVERABLE_KEY, directoryRemove } from "@/app/lib/directory";
import { setUnknownPolicy } from "@/app/lib/menschen-unknown";
import { saveNotifContentSettings, type NotifContentSettings } from "@/app/lib/notif-content";
import { saveNotifSettings, type NotifSettings } from "@/app/lib/notif-settings";
import { PUSH_TRIGGER_KEYS, savePushTriggerSettings, type PushTriggerSettings } from "@/app/lib/push-triggers";
import { writeLocal } from "@/app/lib/local-store";

export { isChildAccount };

/** Alle Benachrichtigungen aus (Master + Sub-Schalter + Per-Typ). */
export const SAFE_CHILD_NOTIF: NotifSettings = {
  push: false,
  messages: false,
  calls: false,
  sounds: false,
  reminderTitle: false,
  contact: false,
  calendar: false,
  task: false,
  list: false,
  files: false,
  moments: false,
  family: false,
  spaces: false,
  reminders: false,
  taskNudges: false,
};

/** Benachrichtigungs-Inhalt maximal sparsam: kein Anrufer-Name, keine Vorschau. */
export const SAFE_CHILD_NOTIF_CONTENT: NotifContentSettings = {
  caller_name: false,
  chat_preview: "none",
};

/** Sämtliche Push-Trigger (geteilte Aufgaben/Listen) aus. */
export const SAFE_CHILD_PUSH_TRIGGERS: PushTriggerSettings = PUSH_TRIGGER_KEYS.reduce(
  (acc, key) => {
    acc[key] = false;
    return acc;
  },
  {} as PushTriggerSettings,
);

export interface SafeDefaultsResult {
  /** True, wenn die server-seitig durchgesetzten Werte (Verzeichnis-Entfernung,
   *  Anfrage-Sperre) bestätigt wurden. False heißt: lokal gesetzt, aber der
   *  Server-Abgleich steht noch aus (z.B. offline) — der lokale Stand ist trotzdem
   *  sicher. */
  serverSynced: boolean;
}

/**
 * Setzt alle selbst veränderbaren Schutz-Einstellungen des aktuellen Konts auf den
 * sichersten Stand. Lokale Schalter greifen sofort; die zwei server-durchgesetzten
 * (Auffindbarkeit, Anfrage-Sperre) werden mit-synchronisiert, soweit erreichbar.
 */
export async function resetToSafeChildDefaults(): Promise<SafeDefaultsResult> {
  let serverSynced = true;

  // 1) Benachrichtigungen komplett aus (spiegelt sich in die Hintergrund-Pfade).
  saveNotifSettings({ ...SAFE_CHILD_NOTIF });
  try {
    if (typeof window !== "undefined") window.dispatchEvent(new Event("aregoland-notifications-changed"));
  } catch {
    /* kein window */
  }

  // 2) Benachrichtigungs-Inhalt anonym.
  saveNotifContentSettings({ ...SAFE_CHILD_NOTIF_CONTENT });

  // 3) Alle Push-Trigger aus.
  savePushTriggerSettings({ ...SAFE_CHILD_PUSH_TRIGGERS });

  const identity = loadIdentity();

  // 4) Nicht öffentlich auffindbar: Verzeichnis-Eintrag entfernen (server-seitig)
  //    und lokalen Schalter aus. Das Feld-Set (DISCOVERABLE_FIELDS_KEY) bleibt
  //    unberührt — ohne Verzeichnis-Eintrag ist es ohnehin wirkungslos, und
  //    loadDiscoverableFields würde ein „alle aus" sowieso auf den Default heben.
  try {
    if (identity?.deviceId) {
      const removed = await directoryRemove(identity.deviceId);
      if (!removed) serverSynced = false;
    } else {
      // Ohne Identität konnte serverseitig nichts entfernt werden — nicht als
      // „synchronisiert" verbuchen (der Toast meldet dann ehrlich „lokal gesetzt").
      serverSynced = false;
    }
  } catch {
    serverSynced = false;
  }
  try {
    writeLocal(DISCOVERABLE_KEY, "false");
    if (typeof window !== "undefined") window.dispatchEvent(new Event("aregoland-discoverable-changed"));
  } catch {
    /* SSR / privater Modus */
  }

  // 5) Keine Pakete von Unbekannten (clientseitiger P2P-Drop).
  setUnknownPolicy("block");

  // 6) Keine Kontakt-Anfragen von Unbekannten (server-seitig, signiert).
  try {
    const ok = await setContactRequestPolicy("block", identity);
    if (!ok) serverSynced = false;
  } catch {
    serverSynced = false;
  }

  return { serverSynced };
}
