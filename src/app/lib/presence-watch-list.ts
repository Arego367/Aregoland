/**
 * Die Beobachtungs-Liste der Inbox-Leitung (`watchIds` + `watchSpaces`).
 *
 * Eigenes Modul, damit sie sich prüfen lässt (`tests/contact-outbox-answer.smoke.mjs`)
 * — der Inbox-Listener selbst ist ein React-Hook ohne Prüf-Aufbau.
 */
import { getVerwalter } from "@/app/auth/identity";
import { loadContacts } from "@/app/auth/contacts";
import { loadLinkedChildren } from "@/app/lib/guardian-children";
import { getContactDevices } from "@/app/lib/contact-device-rosters";
import { contactOutboxTargets, contactOutboxSpaces } from "@/app/lib/contact-outbox";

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
 * `watchSpaces` nennt je Outbox-Ziel das Haus, aus dem die Anfrage kommt — der
 * Grund, den der Server prüft (1377f); der Server sucht Häuser nicht selbst.
 */
export function presenceWatchList(): { watchIds: string[]; watchSpaces: Record<string, string> } {
  const verwalter = getVerwalter();
  const watchIds = [...new Set([
    ...loadLinkedChildren().map((c) => c.childId),
    ...verwalter,
    ...verwalter.flatMap((g) => getContactDevices(g).map((d) => d.deviceId)),
    ...contactOutboxTargets(),
    ...loadContacts().map((c) => c.deviceId),
  ])].filter(Boolean);
  return { watchIds, watchSpaces: contactOutboxSpaces() };
}

