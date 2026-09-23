/**
 * Was die EINGELADENE erfährt, wenn ihr Gerät eine Einladung nicht prüfen kann
 * (2038, Support #130).
 *
 * DER FALL, UND ES IST DER EINZIGE GEMESSENE. Eine Einladung in eine
 * konto-gebundene Gruppe trägt den Nachweis der Gründerin. Liegt sein Stempel
 * mehr als `FUTURE_TOLERANCE_MS` vor der Uhr DIESES Geräts, fällt er durch —
 * fail-closed und richtig so. Gemessen (2038i) ist das der einzige Weg, auf dem
 * zwei ehrliche Menschen hier landen: die beiden Uhren gehen auseinander. Bis
 * 2038 entstand dabei auf keiner der beiden Seiten irgendetwas — sie sah nichts,
 * er sah „unterwegs" (**P16**, **P14**).
 *
 * DIE BEIDEN HARTEN BEDINGUNGEN (Card 0.1.68, „The way out, and where its
 * button stands"), und keine davon ist Geschmack:
 *
 *  1. **Nur von jemandem, mit dem sie schon eine Zeile hat.** Sonst stünde hier
 *     ein Weg, auf dem ein Fremder ihr durch ein kaputtes Paket eine Zeile auf
 *     den Schirm setzt (**S13**). Wer keine Zeile hat, erzeugt nichts; der Grund
 *     geht dann allein in ihre eigene Diagnose.
 *  2. **Kein Text von der Leitung.** Gespeichert wird die Geräte-Kennung des
 *     Absenders und sonst NICHTS — kein Name, kein Gruppen-Name. Der Name kommt
 *     beim Anzeigen aus der Namens-Kaskade (0.1.60), der Gruppen-Name steht
 *     gar nicht da: der Nachweis, der für ihn eingestanden hätte, ist genau
 *     der, der nicht aufging (**S17**).
 *
 * **Die erste Bedingung IST die Obergrenze.** Es gibt einen Eintrag je Absender,
 * nicht je Einladung — eine zweite abgelehnte Einladung desselben Menschen
 * ersetzt seine Zeile, sie stapelt nicht. Fluten kann damit nur, wer schon eine
 * Zeile bei ihr hat, und auch der nur eine. Der Deckel darunter ist der zweite
 * Riegel für den Fall, dass diese Rechnung einmal nicht mehr stimmt (**S12**):
 * er steht hier und nicht bei den Aufrufern.
 *
 * **Die Gruppen-Kennung wird NICHT abgelegt.** Sie wäre der offensichtliche
 * Schlüssel, und sie ist der falsche: je Gruppe ein Eintrag hieße, dass ein
 * Absender mit erfundenen Kennungen beliebig viele Zeilen erzeugt. Der Preis
 * ist benannt: lädt derselbe Mensch in zwei Gruppen ein und beide fallen durch,
 * steht eine Zeile da statt zweier. Sie sagt dasselbe — die Uhren gehen
 * auseinander —, und das gilt für beide.
 */

import { localKey, readLocalList, writeLocalList } from "@/app/lib/local-store";

/** Obergrenze, siehe oben: der zweite Riegel, nicht der erste. */
export const MAX_UNCHECKABLE = 20;

export interface UncheckableInvitation {
  /** Gerät des Absenders — die Kennung, nichts sonst. */
  senderDeviceId: string;
  /** Wann es zuletzt auffiel (ms). Nur die Reihenfolge hängt daran. */
  at: number;
}

const KEY = localKey("aregoland_group_invites_uncheckable", {
  stays: "transport",
  why: "Eine Einladung, die DIESES Gerät nicht prüfen konnte — sie kam nur hier an, und die Uhr, an der es lag, ist die dieses Geräts.",
});

/** Fällt, wenn sich die Liste ändert. Der Kreis hört darauf. */
export const UNCHECKABLE_INVITES_EVENT = "aregoland-uncheckable-invites-changed";

function announce(): void {
  try { window.dispatchEvent(new CustomEvent(UNCHECKABLE_INVITES_EVENT)); } catch { /* SSR / no DOM */ }
}

export function loadUncheckableInvitations(): UncheckableInvitation[] {
  return readLocalList<unknown>(KEY)
    .map((e) => (e && typeof e === "object" && typeof (e as UncheckableInvitation).senderDeviceId === "string"
      ? { senderDeviceId: (e as UncheckableInvitation).senderDeviceId, at: Number((e as UncheckableInvitation).at) || 0 }
      : null))
    .filter((e): e is UncheckableInvitation => !!e && !!e.senderDeviceId);
}

/**
 * Eine nicht prüfbare Einladung vermerken. Der Aufrufer hat vorher beantwortet,
 * dass es die Uhr war (`founderProofOnlyStampAhead`) und dass dieser Absender
 * eine Zeile hat — diese Stelle prüft das nicht noch einmal, sie legt ab.
 *
 * `false` = der Speicher hat es nicht angenommen. Dann steht die Zeile nicht da,
 * und der Aufrufer behauptet nichts anderes (**P16**).
 */
export function noteUncheckableInvitation(senderDeviceId: string, now = Date.now()): boolean {
  if (!senderDeviceId) return false;
  const rest = loadUncheckableInvitations().filter((e) => e.senderDeviceId !== senderDeviceId);
  rest.push({ senderDeviceId, at: now });
  // Am Deckel geht der ÄLTESTE, nicht der neueste: die frischeste Auskunft ist
  // die, die noch jemand gebrauchen kann.
  const liste = rest.length > MAX_UNCHECKABLE
    ? [...rest].sort((a, b) => a.at - b.at).slice(rest.length - MAX_UNCHECKABLE)
    : rest;
  if (!writeLocalList(KEY, liste)) return false;
  announce();
  return true;
}

/**
 * Weg damit — der Knopf „Einladung entfernen" an der Zeile, und derselbe Weg
 * für die Heilung: kommt von diesem Absender eine Einladung durch, ist seine
 * Zeile hinfällig und verschwindet von allein.
 *
 * `false` = der Speicher hat das Entfernen nicht angenommen; dann steht alles
 * unverändert da und der Aufrufer sagt es.
 */
export function dropUncheckableInvitation(senderDeviceId: string): boolean {
  const liste = loadUncheckableInvitations();
  const rest = liste.filter((e) => e.senderDeviceId !== senderDeviceId);
  if (rest.length === liste.length) return true;
  if (!writeLocalList(KEY, rest)) return false;
  announce();
  return true;
}
