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
import { houseMemberWatch } from "@/app/lib/house-member-watch";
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
 * `watchSpaces` nennt je Outbox-Ziel das Haus, aus dem die Anfrage kommt — der
 * Grund, den der Server prüft (1377f); der Server sucht Häuser nicht selbst.
 *
 * 2802i: house members who are no contacts come in the same way — with their
 * house as the reason (`house-member-watch.ts`), after the outbox targets and
 * before the contacts. Without them their key was never learned.
 *
 * 2943 (G LOW 9): beyond the server's 200 the SAME contacts fell out every
 * time (fixed order) — they never got a presence answer at all. The contact
 * part rotates per call, so over a few rounds every contact is watched.
 */
export function presenceWatchList(): { watchIds: string[]; watchSpaces: Record<string, string> } {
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
    houseMembers: Object.entries(houseMemberWatch()),
    contacts: loadContacts().map((c) => c.deviceId),
    outboxSpaces: Object.entries(contactOutboxSpaces()),
    rotation,
  });
  rotation = r.rotation;
  return JSON.parse(r.ret) as { watchIds: string[]; watchSpaces: Record<string, string> };
}

/** 2943: the rotation's offset — the platform's to keep between two calls. */
let rotation = 0;
