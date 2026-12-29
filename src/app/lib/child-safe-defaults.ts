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
import { holdContactRequestPolicy } from "@/app/lib/contact-request-policy";
import { setUnknownCallPolicy, setUnknownPolicy } from "@/app/lib/menschen-unknown";
import { saveNotifContentSettings, type NotifContentSettings } from "@/app/lib/notif-content";
import { saveNotifSettings, type NotifSettings } from "@/app/lib/notif-settings";
import { PUSH_TRIGGER_KEYS, savePushTriggerSettings, type PushTriggerSettings } from "@/app/lib/push-triggers";

/** Alle Benachrichtigungen aus (Master + Sub-Schalter + Per-Typ). */

/** Benachrichtigungs-Inhalt maximal sparsam: kein Anrufer-Name, keine Vorschau. */

/** Sämtliche Push-Trigger (geteilte Aufgaben/Listen) aus. */

export interface SafeDefaultsResult {
  /** True, wenn der server-seitig durchgesetzte Wert (Anfrage-Sperre) bestätigt
   *  wurde. False heißt: lokal gesetzt, aber der
   *  Server-Abgleich steht noch aus (z.B. offline) — der lokale Stand ist trotzdem
   *  sicher. */
  serverSynced: boolean;
}

/**
 * 6660: the switches the reset throws. The app throws its own
 * ({@link resetToSafeChildDefaults} without an argument); the test mode hands
 * in stand-ins, because the real ones travel to the own devices and end the
 * device's push subscription.
 */
export interface SafeResetSwitches {
  level(): number;
  notif(v: NotifSettings): void;
  notifChanged(): void;
  content(v: NotifContentSettings): void;
  triggers(v: PushTriggerSettings): void;
  strangerMessages(p: "block"): void;
  strangerCalls(p: "block"): void;
  /** False: the server did not confirm. */
  requests(p: "block", which: "house" | "link"): Promise<boolean>;
}

const OWN_SWITCHES: SafeResetSwitches = {
  level: loadFskLevel,
  notif: saveNotifSettings,
  notifChanged: () => {
    try {
      if (typeof window !== "undefined") window.dispatchEvent(new Event("aregoland-notifications-changed"));
    } catch {
      /* kein window */
    }
  },
  content: saveNotifContentSettings,
  triggers: savePushTriggerSettings,
  strangerMessages: setUnknownPolicy,
  strangerCalls: setUnknownCallPolicy,
  requests: (p, which) => holdContactRequestPolicy(p, loadIdentity(), which),
};

/**
 * Setzt alle selbst veränderbaren Schutz-Einstellungen des aktuellen Konts auf den
 * sichersten Stand. Lokale Schalter greifen sofort; der server-durchgesetzte
 * (Anfrage-Sperre) wird mit-synchronisiert, soweit erreichbar. Ohne Identität
 * meldet `holdContactRequestPolicy` false — dann steht ehrlich „lokal gesetzt".
 */
export async function resetToSafeChildDefaults(switches: SafeResetSwitches = OWN_SWITCHES): Promise<SafeDefaultsResult> {
  let serverSynced = true;
  const safe = safeChildDefaults();
  // 1) notifications off, 2) content anonymous, 3) every push trigger off,
  // 4) no messages or calls from strangers (two rules since 4936o), 5) no
  // contact requests from strangers — only from 12 (552k: below 12 a
  // stranger's request goes to the guardian; blocking it would make the server
  // refuse every request before the guardian sees one).
  for (const step of safeResetOrder(switches.level())) {
    if (step === "notif") switches.notif({ ...safe.notif });
    else if (step === "notifEvent") switches.notifChanged();
    else if (step === "content") switches.content({ ...safe.content });
    else if (step === "triggers") switches.triggers({ ...safe.triggers });
    else if (step === "unknown") switches.strangerMessages("block");
    else if (step === "unknownCall") switches.strangerCalls("block");
    else if (step === "requests") {
      try {
        // Both switches (6660w): out of a house, and by recommendation or link.
        for (const which of ["house", "link"] as const) {
          if (!await switches.requests("block", which)) serverSynced = false;
        }
      } catch {
        serverSynced = false;
      }
    }
  }
  return { serverSynced };
}

/** What „safest settings" means for a child: every switch off, no preview, no trigger. */
export function safeChildDefaults(): { notif: NotifSettings; content: NotifContentSettings; triggers: PushTriggerSettings } {
  // 4456bp: the safe set is the core's; card 5's trigger names come from here.
  return JSON.parse(queryCard<string>(CoreCard.Account, { guardianApply: { q: "safeChild", triggerKeys: [...PUSH_TRIGGER_KEYS] } }));
}

/** The reset's order at an age level; the request switch only from 12. */
export function safeResetOrder(level: number): string[] {
  return queryCard<string[]>(CoreCard.Account, { guardianApply: { q: "resetOrder", level } });
}
