/**
 * Kontakt-Sender-Outbox (Aufgabe 371c).
 *
 * Reines P2P statt 24-h-Server-Puffer: Wird ein Kontakt-Envelope (Sym-Pairing,
 * Kontakt-Anfrage, Empfehlung) NICHT live an die Gegenseite zugestellt (Ziel
 * offline), merkt sich der Sender hier den Sende-AUFTRAG — NICHT den fertigen,
 * signierten Envelope. Die Eigentümer-Signatur (306) gilt nur 5 Min (Server-
 * Replay-Schutz), eine spätere Wiederholung muss neu signiert werden. Gespeichert
 * wird darum nur, was zum Neu-Signieren+Senden nötig ist: Art, Ziel-ID und der
 * jeweilige Kontext (Sym-Pairing: in-hand Empfänger-Pubkey; Empfehlung: die
 * empfohlene Karte; Kontakt-Anfrage: nichts — der Verzeichnis-Pubkey wird beim
 * Wiederholen frisch geholt).
 *
 * Wiederholung läuft über den schon vorhandenen Presence-Weckruf (kein neuer
 * Server-Push): `use-inbox-listener.ts` watcht die Outbox-Ziele mit und ruft
 * beim `presence_update: online` die Wiederholung in `contact-pairing.ts`. Die
 * Outbox selbst hängt nicht von `contact-pairing.ts` ab (reine Speicher-Schicht),
 * damit kein Import-Kreis entsteht.
 *
 * Rein lokal pro Gerät; `localStorage.clear()` beim Konto-Reset räumt mit.
 *
 * 1377f — WER EINEN AUFTRAG ABSCHLIESST. Der Server sagt einem Absender nur
 * noch, ob sein Rahmen JETZT ankam, wenn er für das Paar einen Grund kennt
 * (Verzeichnis, gemeinsames Haus, Kontakt, Familie, eigenes Konto). Ohne Grund
 * antwortet er `delivered: null` — dieselbe Antwort für online, offline und
 * unbekannt. Ein solcher Auftrag bleibt hier liegen, bis das ZIEL ihn
 * abschließt: durch seine Antwort (ein `sym_pairing` von ihm) oder dadurch,
 * dass es im Paar-Raum sitzt, also den Kontakt hat. Kommt beides nie, endet er
 * nach `CONTACT_OUTBOX_MAX_AGE_MS` — mit einem Hinweis an den Menschen, nie
 * still (P16, P14).
 */

import { writeLocal, localKey } from "@/app/lib/local-store";
export type ContactOutboxKind = 'sym-pairing' | 'contact-request' | 'contact-share';

export interface ContactOutboxItem {
  kind: ContactOutboxKind;
  /** Arego-ID des Ziels (Empfänger der Zustellung). */
  targetDeviceId: string;
  /** Anzeigename des Ziels, falls lokal bekannt — nur für die Hinweis-Karte. */
  targetDisplayName?: string;
  /** Sym-Pairing: der in-hand Empfänger-Pubkey (366x: erneutes Sealen des Namens). */
  recipientPublicKeyJwk?: JsonWebKey | null;
  /** Empfehlung („Teilen", 343b): die empfohlene Karte. 1377f: samt dem
   *  öffentlichen Schlüssel der empfohlenen Person — ohne ihn kann der
   *  Empfänger seine Anfrage nicht versiegeln. */
  recommended?: { deviceId: string; displayName: string; publicKeyJwk?: JsonWebKey | null };
  /** 1377f: Kontakt-Anfrage aus einem Haus (Mitglieder-Liste) — das Haus ist
   *  der Grund, den der Server prüfen kann (beide sind darin). */
  spaceId?: string;
  /** Unix-ms, wann der Auftrag ZUERST eingereiht wurde. Ein erneutes Einreihen
   *  desselben Auftrags lässt ihn stehen — sonst liefe die Frist nie ab. */
  queuedAt: number;
  /** 1377f: Unix-ms des letzten Weckrufs an das Ziel (höchstens einmal je
   *  `CONTACT_OUTBOX_WAKE_GAP_MS`) — ohne Auskunft weiß der Absender nicht, ob
   *  das Ziel gerade da ist, und soll es trotzdem nicht bei jedem eigenen
   *  Verbinden anklingeln. */
  wokeAt?: number;
  /** 1377f: Unix-ms des letzten Versuchs, auf den der Server KEINE Auskunft gab
   *  (`delivered: null`). Solange er jünger ist als `CONTACT_OUTBOX_WAKE_GAP_MS`,
   *  geht der Auftrag beim eigenen Verbinden nicht wieder hinaus (`flushContactOutbox`):
   *  ohne Auskunft weiß der Absender nie, ob er schon ankam, und ein abgelehnter
   *  Auftrag käme sonst bei jedem Verbinden wieder beim Empfänger an — und bei
   *  einem Touch-Konto mit einer Fingerabdruck-Abfrage je Verbinden. */
  ohneAuskunftAt?: number;
}

/** 1377f: Nach so langer Zeit ohne Abschluss durch das Ziel endet ein Auftrag
 *  — mit Hinweis an den Menschen (P14). 30 Tage: lang genug für jemanden, der
 *  die App selten öffnet; kurz genug, dass eine liegengebliebene Anfrage nicht
 *  für immer weiter anklopft. */
export const CONTACT_OUTBOX_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
/** 1377f: Mindestabstand zwischen zwei Weckrufen für denselben Auftrag. */
export const CONTACT_OUTBOX_WAKE_GAP_MS = 24 * 60 * 60 * 1000;
/** 1377f: Ereignis, wenn Aufträge ohne Abschluss abgelaufen sind — die App
 *  zeigt dafür einen Hinweis (detail: die abgelaufenen Aufträge). */
export const CONTACT_OUTBOX_EXPIRED = 'aregoland-contact-outbox-expired';
/** 1377f: Ereignis, wenn die Obergrenze der Warteschlange Aufträge verdrängt
 *  hat (detail: die verdrängten). Vorher fielen sie still heraus (Prüf-Helfer
 *  zu 1377f) — mit Aufträgen, die bis zu 30 Tagen liegen, ist das kein Randfall. */
export const CONTACT_OUTBOX_DROPPED = 'aregoland-contact-outbox-dropped';
/** Obergrenze der Warteschlange. */
export const CONTACT_OUTBOX_MAX = 50;

const KEY = localKey("aregoland_contact_outbox", {
  stays: "transport",
  why: "Sende-Aufträge für Ziele, die gerade offline sind; werden neu signiert und wiederholt.",
});
export const CONTACT_OUTBOX_CHANGED = 'aregoland-contact-outbox-changed';

function emitChanged(): void {
  try {
    window.dispatchEvent(new CustomEvent(CONTACT_OUTBOX_CHANGED));
  } catch {
    /* kein window (SSR/Test) */
  }
}

export function loadContactOutbox(): ContactOutboxItem[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr)
      ? arr.filter(
          (i): i is ContactOutboxItem =>
            i && typeof i.targetDeviceId === 'string' && typeof i.kind === 'string',
        )
      : [];
  } catch {
    return [];
  }
}

function save(items: ContactOutboxItem[]): void {
  // FIFO-Cap. 1377f: was dabei herausfällt, wird gemeldet, nicht still verworfen.
  const verdraengt = items.length > CONTACT_OUTBOX_MAX ? items.slice(0, items.length - CONTACT_OUTBOX_MAX) : [];
  try {
    writeLocal(KEY, JSON.stringify(items.slice(-CONTACT_OUTBOX_MAX)));
  } catch {
    /* Quota — Best-Effort */
  }
  if (verdraengt.length) {
    try {
      window.dispatchEvent(new CustomEvent(CONTACT_OUTBOX_DROPPED, { detail: verdraengt }));
    } catch {
      /* kein window (SSR/Test) */
    }
  }
}

/** Auftrag einreihen. Dedup pro (kind, targetDeviceId), damit eine erneut
 *  ausgelöste Anfrage keine Doppel-Einträge stapelt.
 *
 *  1377f: Steht derselbe Auftrag schon da, bleibt sein `queuedAt` (und
 *  `wokeAt`) stehen, und es geht KEIN Änderungs-Ereignis raus. Das Ereignis
 *  schickt ein `update_presence`, und dessen Antwort kann eine Wiederholung
 *  auslösen — feuerte jede Wiederholung wieder das Ereignis, liefe das im
 *  Kreis (gelesen vom Prüf-Helfer zu 1377f). Neue Felder (etwa der Schlüssel
 *  einer Empfehlung) werden trotzdem übernommen. */
export function addContactOutbox(item: ContactOutboxItem): void {
  const all = loadContactOutbox();
  const existing = all.find((i) => i.kind === item.kind && i.targetDeviceId === item.targetDeviceId);
  const items = all.filter((i) => i !== existing);
  const merged: ContactOutboxItem = existing
    ? { ...existing, ...item, queuedAt: existing.queuedAt, ...(existing.wokeAt ? { wokeAt: existing.wokeAt } : {}) }
    : item;
  items.push(merged);
  save(items);
  if (!existing) emitChanged();
}

/** 1377f: Weckruf für diesen Auftrag fällig? Merkt sich den Zeitpunkt, wenn ja. */
export function claimContactOutboxWake(kind: ContactOutboxKind, targetDeviceId: string, now = Date.now()): boolean {
  const items = loadContactOutbox();
  const item = items.find((i) => i.kind === kind && i.targetDeviceId === targetDeviceId);
  if (!item) return true;
  if (item.wokeAt && now - item.wokeAt < CONTACT_OUTBOX_WAKE_GAP_MS) return false;
  item.wokeAt = now;
  save(items);
  return true;
}

/** 1377f: Abgelaufene Aufträge herausnehmen und zurückgeben (für den Hinweis). */
export function takeExpiredContactOutbox(now = Date.now()): ContactOutboxItem[] {
  const items = loadContactOutbox();
  const expired = items.filter((i) => typeof i.queuedAt === 'number' && now - i.queuedAt > CONTACT_OUTBOX_MAX_AGE_MS);
  if (expired.length) {
    save(items.filter((i) => !expired.includes(i)));
    emitChanged();
  }
  return expired;
}

/** 1377f: Die Häuser, die für Outbox-Ziele als Grund genannt sind
 *  (`watchSpaces` im `auth`/`update_presence`). */
export function contactOutboxSpaces(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const i of loadContactOutbox()) if (i.spaceId && !out[i.targetDeviceId]) out[i.targetDeviceId] = i.spaceId;
  return out;
}

export function removeContactOutbox(kind: ContactOutboxKind, targetDeviceId: string): void {
  const items = loadContactOutbox();
  const next = items.filter((i) => !(i.kind === kind && i.targetDeviceId === targetDeviceId));
  if (next.length !== items.length) {
    save(next);
    emitChanged();
  }
}

/** Alle offenen Aufträge an ein bestimmtes Ziel. */
export function getContactOutboxForTarget(targetDeviceId: string): ContactOutboxItem[] {
  return loadContactOutbox().filter((i) => i.targetDeviceId === targetDeviceId);
}

/** Eindeutige Ziel-IDs — für die Presence-Watch-Liste (`watchIds`), damit der
 *  Server den Weckruf schickt, sobald ein Outbox-Ziel online geht. */
export function contactOutboxTargets(): string[] {
  return [...new Set(loadContactOutbox().map((i) => i.targetDeviceId))];
}
