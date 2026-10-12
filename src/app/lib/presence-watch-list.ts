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
 */
export function presenceWatchList(): { watchIds: string[]; watchSpaces: Record<string, string> } {
  const verwalter = getVerwalter();
  const houseMembers = houseMemberWatch();
  const head = [...new Set([
    ...loadLinkedChildren().map((c) => c.childId),
    ...verwalter,
    ...verwalter.flatMap((g) => getContactDevices(g).map((d) => d.deviceId)),
    ...contactOutboxTargets(),
    ...Object.keys(houseMembers),
  ])].filter(Boolean);
  const headSet = new Set(head);
  const contacts = [...new Set(loadContacts().map((c) => c.deviceId))].filter((id) => id && !headSet.has(id));
  // 2943 (G LOW 9): beyond the server's 200 the SAME contacts fell out every
  // time (fixed order) — they never got a presence answer at all. The contact
  // part now rotates per call, so over a few rounds every contact is watched.
  const room = Math.max(0, WATCH_MAX - head.length);
  let rotated = contacts;
  if (contacts.length > room && contacts.length > 0) {
    const start = rotation % contacts.length;
    rotation = (rotation + Math.max(1, room)) % contacts.length;
    rotated = [...contacts.slice(start), ...contacts.slice(0, start)];
  }
  const watchIds = [...head, ...rotated];
  return { watchIds, watchSpaces: { ...houseMembers, ...contactOutboxSpaces() } };
}

/** 2943: what the server takes (see head comment) and the rotation offset. */
const WATCH_MAX = 200;
let rotation = 0;

