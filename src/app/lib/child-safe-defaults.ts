/**
 * Ein-Klick-Rücksetzung auf die sichersten Schutz-Einstellungen für Kind-Konten
 * (552k — DSA Art. 28 / EU-Kommission-Leitlinie C/2025/5519, Abschnitt 6.3.1.18).
 *
 * Die Leitlinie verlangt, dass Minderjährige ihre Einstellungen mit EINEM Klick auf
 * die sichersten Werte zurücksetzen können. Das deckt den in 6.3.1 definierten
 * Mindestschutz ab: keine Benachrichtigungen (kein Engagement-/Sucht-Sog), keine
 * Kontakt-Anfragen und keine Pakete von Unbekannten. (Ein öffentliches
 * Verzeichnis, aus dem man sich austragen müsste, gibt es nicht mehr.)
 *
 * Bewusst NICHT angefasst:
 *  - Identität, FSK-Stufe, Sprache, Dunkelmodus — kein Schutz-Setting, sondern
 *    Konto-/UI-Zustand.
 *  - Vom Verwalter gesetzte Werte (Ruhezeiten-Verwalter, genehmigte Kontakte) —
 *    die gehören dem Verwalter, nicht dem Kind.
 *  - Haus-Engagement (Like-/Upvote-Zähler, `room_likes`) — liegt am Verwalter-
 *    Kanal und wird mit dem Haus-Komplettumbau separat behandelt (Aras 552o).
 *  - Votes on questions in a house call (`call_votes`, 556) — also a guardian
 *    setting, so not the child's to reset.
 *
 * Alles Zurückgesetzte ist reversibel: das Kind (oder sein Verwalter) kann jede
 * Einstellung danach jederzeit wieder anpassen. Kontakte, Nachrichten und das Konto
 * bleiben unverändert — dies ist KEIN Lösch- oder Konto-Reset.
 */

import { loadIdentity } from "@/app/auth/identity";
import { loadFskLevel } from "@/app/lib/child-lock";
import { queryCard, CoreCard } from "@/app/lib/core/app-core";
import { setContactRequestPolicy } from "@/app/lib/contact-request-policy";
import { setUnknownCallPolicy, setUnknownPolicy } from "@/app/lib/menschen-unknown";
import { saveNotifContentSettings, type NotifContentSettings } from "@/app/lib/notif-content";
import { saveNotifSettings, type NotifSettings } from "@/app/lib/notif-settings";
import { PUSH_TRIGGER_KEYS, savePushTriggerSettings, type PushTriggerSettings } from "@/app/lib/push-triggers";

/** Alle Benachrichtigungen aus (Master + Sub-Schalter + Per-Typ). */
export const SAFE_CHILD_NOTIF: NotifSettings = {
  push: false,
  messages: false,
  calls: false,
  sounds: false,
  reminderTitle: false,
  widgetTitles: false,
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
  requestActions: false,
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
  /** True, wenn der server-seitig durchgesetzte Wert (Anfrage-Sperre) bestätigt
   *  wurde. False heißt: lokal gesetzt, aber der
   *  Server-Abgleich steht noch aus (z.B. offline) — der lokale Stand ist trotzdem
   *  sicher. */
  serverSynced: boolean;
}

/**
 * Setzt alle selbst veränderbaren Schutz-Einstellungen des aktuellen Konts auf den
 * sichersten Stand. Lokale Schalter greifen sofort; der server-durchgesetzte
 * (Anfrage-Sperre) wird mit-synchronisiert, soweit erreichbar. Ohne Identität
 * meldet `setContactRequestPolicy` false — dann steht ehrlich „lokal gesetzt".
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

  // 4) Keine Nachrichten und keine Anrufe von Unbekannten (clientseitiger
  // P2P-Drop; seit 4936o zwei Regeln).
  setUnknownPolicy("block");
  setUnknownCallPolicy("block");

  // 5) Keine Kontakt-Anfragen von Unbekannten (server-seitig, signiert) — only
  // from 12, where the child decides its own contacts. Below 12 a stranger's
  // request goes to the guardian; blocking it here would make the server refuse
  // every request (`requests_disabled`) before the guardian ever sees one, and
  // the child could not undo it (the switch is hidden and locked below 12).
  // 3900f: the age rule is the core's (card 2, part `guardianApply`).
  const { blockRequests } = queryCard<{ blockRequests: boolean }>(CoreCard.Account, {
    guardianApply: { q: "safeDefaults", level: loadFskLevel() },
  });
  if (blockRequests) {
    try {
      const ok = await setContactRequestPolicy("block", identity);
      if (!ok) serverSynced = false;
    } catch {
      serverSynced = false;
    }
  }

  return { serverSynced };
}
