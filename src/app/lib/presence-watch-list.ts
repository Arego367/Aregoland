/**
 * Die Beobachtungs-Liste der Inbox-Leitung (`watchIds`).
 *
 * Eigenes Modul, damit sie sich prüfen lässt (`tests/contact-outbox-answer.smoke.mjs`)
 * — der Inbox-Listener selbst ist ein React-Hook ohne Prüf-Aufbau.
 */
import { getVerwalter } from "@/app/auth/identity";
import { loadContacts } from "@/app/auth/contacts";
import { loadLinkedChildren } from "@/app/lib/guardian-children";
import { getContactDevices } from "@/app/lib/contact-device-rosters";
import { contactOutboxTargets } from "@/app/lib/contact-outbox";
import { lineAsk } from "@/app/lib/core/line-core";

/**
 * 1377f (Regel 5) — Die Beobachtungs-Liste für `auth` UND `update_presence`,
 * EINE Stelle. Bis 1377f schickte `update_presence` nach einer Outbox-Änderung
 * nur Kontakte und Outbox-Ziele, ohne Kinder, Verwalter und deren Zweitgeräte
 * (gelesen vom Prüf-Helfer, 1377h). Die Antwort darauf ist eine Momentaufnahme,
 * und `noteGuardianPresence` ERSETZT damit den ganzen Stand der Kind→Verwalter-
 * Warteschlange: nach jeder Outbox-Änderung galten die Verwalter-Geräte darum
 * als unerreichbar, obwohl sie da waren. Jetzt fragen beide Wege dieselbe Liste.
 *
 * Reihenfolge mit Absicht: Familie und Outbox-Ziele zuerst, dann die Kontakte.
 * Der Server nimmt höchstens 200 — fällt jemand heraus, dann ein Kontakt, der
 * dafür nichts braucht, nicht der Verwalter, an dem eine Meldung hängt.
 *
 * 5530og: a house is no reason at our server any more (a house runs over its own
 * node), so no house and no member who is no contact is named here; such a
 * member's key comes from the house's member list (`learnKeyFromRoster`).
 *
 * 2943 (G LOW 9): beyond the server's 200 the SAME contacts fell out every
 * time (fixed order) — they never got a presence answer at all. The contact
 * part rotates per call, so over a few rounds every contact is watched.
 */
export function presenceWatchList(): { watchIds: string[] } {
  // 4454b: the order, the doubles and the rotation are the core's (card 0's
  // part `line`, card 0 0.134.8); this file hands in what the stores answer
  // and keeps the rotation's offset between two calls.
  const verwalter = getVerwalter();
  const r = lineAsk<{ ret: string; rotation: number }>({
    q: "watchList",
    children: loadLinkedChildren().map((c) => c.childId),
    guardians: verwalter,
    guardianDevices: verwalter.flatMap((g) => getContactDevices(g).map((d) => d.deviceId)),
    outboxTargets: contactOutboxTargets(),
    contacts: loadContacts().map((c) => c.deviceId),
    rotation,
  });
  rotation = r.rotation;
  return JSON.parse(r.ret) as { watchIds: string[] };
}

/** 2943: the rotation's offset — the platform's to keep between two calls. */
let rotation = 0;
