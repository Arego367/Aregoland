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
 */

import { writeLocal } from "@/app/lib/local-store";
export type ContactOutboxKind = 'sym-pairing' | 'contact-request' | 'contact-share';

export interface ContactOutboxItem {
  kind: ContactOutboxKind;
  /** Arego-ID des Ziels (Empfänger der Zustellung). */
  targetDeviceId: string;
  /** Anzeigename des Ziels, falls lokal bekannt — nur für die Hinweis-Karte. */
  targetDisplayName?: string;
  /** Sym-Pairing: der in-hand Empfänger-Pubkey (366x: erneutes Sealen des Namens). */
  recipientPublicKeyJwk?: JsonWebKey | null;
  /** Empfehlung („Teilen", 343b): die empfohlene Karte. */
  recommended?: { deviceId: string; displayName: string };
  /** Unix-ms, wann der Auftrag eingereiht wurde. */
  queuedAt: number;
}

const KEY = 'aregoland_contact_outbox';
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
  try {
    // FIFO-Cap: Pending-Aufträge sind selten (offline-Ziele); 50 reicht weit.
    writeLocal(KEY, JSON.stringify(items.slice(-50)));
  } catch {
    /* Quota — Best-Effort */
  }
}

/** Auftrag einreihen. Dedup pro (kind, targetDeviceId) — jüngster gewinnt,
 *  damit eine erneut ausgelöste Anfrage keine Doppel-Einträge stapelt. */
export function addContactOutbox(item: ContactOutboxItem): void {
  const items = loadContactOutbox().filter(
    (i) => !(i.kind === item.kind && i.targetDeviceId === item.targetDeviceId),
  );
  items.push(item);
  save(items);
  emitChanged();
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
