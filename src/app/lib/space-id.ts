/**
 * Die Haus-Kennung trägt ihren Gründer in sich.
 *
 * **Der Befund, der das nötig macht** (1267/1273, gemessen): Die Kennung war
 * `space-<Zeitstempel in Basis 36>` — im Voraus ausrechenbar. Für ein Haus, von
 * dem der Server noch nie gehört hatte, wurde der **erste Anrufer zum Gründer**,
 * auch für eine Kennung, zu der es noch gar kein Haus gab: 20 Kennungen in 64 ms
 * besetzt, keine abgelehnt. Der echte Gründer stand danach mit einem 403 vor
 * seinem eigenen Haus. Ein zweiter Zugriff aus derselben Eigenschaft: mit einer
 * ratbaren Kennung ließ sich durchzählen, **welche privaten Häuser es gibt** —
 * 2435 geratene Kennungen pro Sekunde auf einer einzigen Leitung, 0 abgewiesen
 * (1535).
 *
 * **Die Bauart** ist die der Personen-Kennung (`deviceIdSelfCertifies`): die
 * Kennung beweist sich selbst, statt dass der Server irgendwo nachschlägt.
 *
 * ```
 *   space-<rand>-<marker>
 *          │       └─ sha256("aregoland-space-id-v1|<rand>|<gründer>") → 24 Hex
 *          └───────── 16 Byte aus dem CSPRNG → 32 Hex
 * ```
 *
 * Kennt der Server ein Haus noch nicht, muss seine Kennung zum **nachgewiesenen**
 * Anrufer passen. Damit ist Vorab-Besetzen **unmöglich statt verboten** (**S12**):
 *
 * * Ein Fremder kann zwar eine Kennung ausrechnen, die auf ein fremdes Konto
 *   zeigt — der Marker ist kein Geheimnis. Benutzen kann er sie nicht: der Anker
 *   verlangt zusätzlich den Besitz-Nachweis für genau diese Gründer-Kennung
 *   (`verifyIdentityOwnership`). Er kann also nur Kennungen anlegen, die auf ihn
 *   selbst zeigen.
 * * Die Kennung eines KÜNFTIGEN Gründers kann er nicht vorwegnehmen, weil deren
 *   Zufalls-Anteil aus 128 Bit CSPRNG stammt. Das ist die Zahl, an der die
 *   Messung aus 1535 hängt: bei 2435 Versuchen je Sekunde ist Durchzählen
 *   aussichtslos, während ein Zeitstempel in Sekunden durchgezählt WAR.
 *
 * **Der Zeitstempel ist raus.** Er trug zur Eindeutigkeit nichts mehr bei,
 * sobald 128 Bit Zufall danebenstehen, und verriet nur noch den
 * Gründungszeitpunkt.
 *
 * **Das `space-`-Präfix bleibt.** Es ist die einzige Formprüfung im Baum
 * (`CalendarScreen`, „ist diese Kennung ein Haus?").
 *
 * **Was das NICHT löst:** Bestands-Häuser behalten die Zeitstempel-Form und
 * bleiben durchzählbar — die neue Form hilft nur neuen Häusern. Und sie schließt
 * die Meta-Leitung nicht: wer eine Kennung KENNT, kommt dort weiterhin hinein.
 * Der Riegel dafür ist ein anderer und läuft getrennt (Mitgliedschaft am
 * Beitritt, Deckblatt 1535).
 *
 * Die Gegenseite steht in `signaling-server/server.js` (`spaceIdBindsTo`) und
 * muss Zeichen für Zeichen dieselbe Zeichenkette hashen — darum steht die
 * kanonische Form hier als eine Funktion und nicht zweimal ausgeschrieben.
 */

import { houseAsk, houseText } from "@/app/lib/core/house-core";

/** 16 Byte = 128 Bit Zufall, als 32 Hex-Zeichen. */
const RAND_BYTES = 16;

const toHex = (bytes: Uint8Array): string =>
  Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");

/**
 * 3901b: die Form, der Marker (SHA-256 über die kanonische Zeichenkette
 * `aregoland-space-id-v1|<rand>|<gründer-hex>`, die ersten 24 Hex) und der
 * Vergleich laufen im Kern (`core/src/cards/house/ids.rs`, Start-Modul). Der
 * Zufall bleibt beim CSPRNG der Plattform und geht als 32 Hex hinein — der
 * Kern nimmt keine andere Breite an.
 */
function csprngHex(what: string): string {
  if (!crypto?.getRandomValues) throw new Error(`${what}: kein CSPRNG verfügbar`);
  return toHex(crypto.getRandomValues(new Uint8Array(RAND_BYTES)));
}

/** Trägt diese Kennung die neue, gebundene Form? (Sagt nichts über den Gründer.) */
export function isBoundSpaceId(spaceId: string): boolean {
  return houseAsk<boolean>("ids", { q: "bound", id: houseText(spaceId) });
}

/**
 * Eine neue Haus-Kennung für diesen Gründer.
 *
 * `crypto.getRandomValues` ist der CSPRNG der Plattform — kein `Math.random`,
 * kein Zeitstempel. Wirft, wenn es ihn nicht gibt: eine Kennung ohne echten
 * Zufall wäre schlimmer als gar keine, weil sie wie eine gebundene aussähe
 * (**S10**: keine Antwort ist ein Nein).
 */
export async function createSpaceId(founderId: string): Promise<string> {
  let rand: string | undefined;
  const ask = () => houseAsk<string>("ids", { q: "spaceId", founder: houseText(founderId), rand: rand ?? "0".repeat(32) });
  // An unusable founder id is refused before any randomness is drawn.
  try {
    ask();
  } catch (err) {
    if ((err as { rule?: string })?.rule === "house-founder-id") throw new Error("createSpaceId: unbrauchbare Gründer-Kennung");
    throw err;
  }
  rand = csprngHex("createSpaceId");
  return ask();
}

/**
 * Gehört diese Kennung zu diesem Gründer?
 *
 * `false` auch für die Bestands-Form — sie bindet an niemanden, und „bindet
 * nicht" darf hier nicht wie „bindet an dich" aussehen. Wer die Bestands-Form
 * durchlassen will, prüft das ausdrücklich mit {@link isBoundSpaceId}.
 */
export async function spaceIdBindsTo(spaceId: string, founderId: string): Promise<boolean> {
  return houseAsk<boolean>("ids", { q: "bindsTo", id: houseText(spaceId), founder: houseText(founderId) });
}

/** Was im Haus eine eigene Kennung bekommt: Kanal, Raum, Beitrag, Kommentar, Rolle. */
export type SpaceItemKind = "ch" | "sub" | "post" | "cmt" | "role";

/**
 * Eine neue Kennung für etwas IM Haus: `<art>-<32 Hex>`.
 *
 * **Der Befund** (1267/1275): Diese Kennungen waren `<art>-<Date.now() in
 * Basis 36>` — dieselbe durchzählbare Form, die das Haus selbst hatte, und zwei
 * Kanäle aus derselben Millisekunde bekamen dieselbe Kennung. Jetzt trägt jede
 * 128 Bit aus dem CSPRNG, wie die Haus-Kennung oben.
 *
 * **Kein Zeitstempel mehr, und nichts verliert ihn.** Geprüft (1275): nichts im
 * Baum rechnet aus einer dieser Kennungen die Zeit zurück oder sortiert nach
 * ihr. Kanäle, Räume, Beiträge und Kommentare tragen ihren Zeitpunkt ehrlich in
 * `createdAt`; Rollen haben keinen und brauchen keinen (Reihenfolge = Liste).
 *
 * **Die Art bleibt vorn.** Der Server prüft Beitrags-Kennungen auf ihre Form
 * (`POST_ID_FORM`, `server.js`); er kennt beide Formen. Bestands-Kennungen
 * bleiben, wie sie sind — Kennungen sind undurchsichtige Zeichenketten (**S15**).
 *
 * **Kein Geheimnis.** Wer im Haus war, kennt sie; kein Schutz stützt sich darauf
 * (**S12**). Hier fällt nur das Durchprobieren weg.
 */
export function createSpaceItemId(kind: SpaceItemKind): string {
  return houseAsk<string>("ids", { q: "itemId", kind: String(kind), rand: csprngHex("createSpaceItemId") });
}
