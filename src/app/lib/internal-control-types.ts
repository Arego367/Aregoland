/**
 * Interne `_t`-Steuerpaket-Typen — Pakete, die der Empfänger STILL verarbeitet und
 * NIE als Chat-Text rendert (507b/539a). Normalerweise trägt jedes dieser Pakete
 * einen Envelope-Typ (`msg.t`) und wird im P2P-Empfangs-Switch sauber abgezweigt.
 * Geht der Envelope-Typ unterwegs verloren (Transport-Race rund um 503/506) und
 * fällt das Paket in den Chat-Fallback durch, fängt diese Liste es dort ab: ein
 * `_t`, das hier steht, ist garantiert kein Chat-Inhalt und darf nie als rohes
 * JSON in der Unterhaltung auftauchen. Die regulär gerenderten Chat-Typen
 * (`file`, `group_msg`, `msg`) stehen bewusst NICHT in dieser Liste.
 *
 * Eigene Datei (539a), damit Empfangspfad (p2p-manager) und Anzeige-Pfad
 * (menschen-Liste) DIESELBE Wahrheit teilen, ohne den schweren p2p-manager zu
 * importieren.
 */
import { CoreCard, queryCard } from '@/app/lib/core/app-core';

/*
 * 4931b: the list and both questions are the core's (card App part `wire`,
 * `core/src/cards/app/wire_small.rs`, card 0 0.134.8) — the receive path
 * (p2p-manager) and the people list (menschen) ask the same.
 */
function wire<T>(q: string, a: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.App, { wire: { q, a: JSON.stringify(a) } });
}

/** Is `t` the `_t` of an internal packet (never shown as chat)? */
export function isInternalControlType(t: unknown): boolean {
  return wire<boolean>('internal', { t });
}

/**
 * 539a: String-Ebene-Netz für den Fall, dass ein internes Steuerpaket gar nicht
 * sauber als JSON-Objekt im Chat-Fallback landet (abgeschnittenes/fragmentiertes
 * Frame, doppelt kodierter Text, verlorener Envelope-Typ). Greift, sobald der
 * Rohtext den `_t`-Marker eines internen Typs ({@link isInternalControlType}) trägt — so erscheint
 * NIE rohes `{"_t":"device_roster",…}` in der Unterhaltung oder als Vorschau, auch
 * wenn `JSON.parse` scheitert. Bewusst auf den `_t`-Marker beschränkt, damit eine
 * harmlose Chat-Nachricht, die zufällig diese Wörter enthält, nicht verschluckt wird.
 */
export function looksLikeInternalControlText(raw: unknown): boolean {
  return wire<boolean>('looksInternal', { raw });
}
