/**
 * Aregoland — die Bausteine der Haus-Webseite (Deckblatt 1421, Card 6.102).
 *
 * Seit 3400cw liegen die Bausteine auf den Geräten des GRÜNDERS
 * (`space-site-store.ts`, Topf `house_site`) und gehen von dort an den Knoten
 * des Hauses (`space-site-node.ts`) — nicht an unseren Server (Aras 3400q:
 * eine öffentliche Seite liegt nur beim Knoten des Gründers). Seit 3400cy geht
 * auch keine Kopie mehr an den Server.
 *
 * EIN BAUSTEIN JE AUFRUF, Voll-Ersatz für genau diesen einen: die Oberfläche
 * arbeitet Baustein für Baustein — ein Schalter, ein Aufruf.
 *
 * WAS HINAUSGEHT: genau der Text, den der Gründer für diesen Baustein
 * geschrieben hat, und ob der Baustein an ist — vorher in einem Dialog Feld für
 * Feld gesehen (**S6**). Nichts sonst aus dem Haus, und es gibt keinen
 * Vorgabewert, der etwas einschaltet (**P16**).
 */

import { hausIdentity } from '@/app/lib/identities/haus-identity';
import { houseText as HT, houseWishesAsync } from "@/app/lib/core/house-core";
import { SITE_RULES, siteAsk, siteEntryKept, type SiteEntry } from "@/app/lib/space-site-store";
import type { TFunction } from "@/i18n/lookup";

// 4016f: the decisions below run on the core (`core/src/cards/house/site.rs`,
// card 6 6.141 part 9f) — the identity, the hand-over to the node and the
// texts stay here. `SITE_LIMITS` and `SITE_OFFEN_BAUSTEINE` stay as the
// table the forms read their lengths from; the core holds the same one
// (`siteLimits`, held equal by tests/house-site-adapter.smoke.mjs).

/**
 * Die festen Baustein-Kennungen. Der Knoten (daemon/public-page.js) kennt
 * dieselben; `checkSiteBlock` weist alles andere mit `unknown_block` ab.
 */
export type SiteBlockId =
  | "kopf"
  | "impressum"
  | "app"
  | "willkommen"
  | "links"
  | "angebot"
  | "beitreten"
  | "kontakt"
  | "news"
  | "termine"
  | "dateien"
  | "recht:datenschutz"
  | "recht:agb"
  | "recht:widerruf";

/** Die Zeichen-Obergrenzen je Feld — dieselben, die der Knoten durchsetzt. */
export const SITE_LIMITS: Record<SiteBlockId, {
  felder: Record<string, number>;
  maxEintraege: number;
  /** 3312x: Felder eines Listen-Bausteins NEBEN der Liste (die Überschrift); allein kein Inhalt. */
  kopf?: Record<string, number>;
}> = {
  kopf: { felder: {}, maxEintraege: 0 },
  // `ustid` trägt die ANGABE zur Umsatzsteuer, nicht nur eine Nummer: bei
  // kleinen Häusern ist das ein Satz („Kleinunternehmer nach § 19 UStG — keine
  // Umsatzsteuer-Identifikationsnummer"), und der ist länger als 60 Zeichen.
  impressum: { felder: { name: 200, address: 400, contact: 300, vertretung: 200, register: 200, ustid: 200 }, maxEintraege: 0 },
  // 3312o: „Zur App" — nur der Schalter; Text und Ziel des Knopfs stehen fest.
  app: { felder: {}, maxEintraege: 0 },
  willkommen: { felder: { heading: 120, text: 2_000 }, maxEintraege: 0 },
  // 3312o: die einzige Stelle, an der eine Adresse ein Link wird — nur `https:`.
  links: { felder: { title: 120, url: 2_000 }, maxEintraege: 12 },
  angebot: { felder: { title: 120, text: 400 }, maxEintraege: 12, kopf: { heading: 120 } },
  // 3312ab: „Haus beitreten" — `invite` nimmt der Server nur in unserer Form.
  beitreten: { felder: { heading: 120, text: 2_000, invite: 200 }, maxEintraege: 0 },
  kontakt: { felder: { address: 400, phone: 60, email: 120, hours: 400 }, maxEintraege: 0 },
  news: { felder: { title: 200, text: 2_000, date: 20 }, maxEintraege: 20 },
  // Kein eigener Inhalt — nur der Schalter. Der Inhalt kommt aus dem Haus
  // mit dem Paket an den Knoten (space-site-node.ts).
  termine: { felder: {}, maxEintraege: 0 },
  dateien: { felder: {}, maxEintraege: 0 },
  "recht:datenschutz": { felder: { text: 20_000 }, maxEintraege: 0 },
  "recht:agb": { felder: { text: 20_000 }, maxEintraege: 0 },
  "recht:widerruf": { felder: { text: 20_000 }, maxEintraege: 0 },
};

export interface SiteBlockPayload {
  /** Impressum: die Pflichtangaben nach § 5 DDG. */
  name?: string;
  vertretung?: string;
  register?: string;
  ustid?: string;
  contact?: string;
  heading?: string;
  text?: string;
  address?: string;
  phone?: string;
  email?: string;
  hours?: string;
  /** 3312ab: „Haus beitreten" — `https://app.aregoland.eu/?invite=<Kurzcode>`. */
  invite?: string;
  /** 3312az: steht der Baustein oben offen statt als Kachel? Fehlt es, gilt {@link siteBlockOffen}. */
  open?: boolean;
  items?: Array<{ title?: string; text?: string; date?: string; url?: string }>;
}

/**
 * 3312az (card 0.1.102 piece 7): die Bausteine, die „oben offen" stehen
 * können. Spiegel von `SITE_OFFEN_BLOCKS` in `signaling-server/server.js`.
 * Impressum, Zur App, die Kopfzeile und die Rechtstexte haben ihren festen
 * Platz und darum keinen Schalter.
 */
export const SITE_OFFEN_BAUSTEINE: readonly SiteBlockId[] = [
  "willkommen", "links", "angebot", "beitreten", "kontakt", "news", "termine", "dateien",
];

/** Steht dieser Baustein oben offen? Ohne Angabe nur Willkommen (Aras, 3312aw). */
export function siteBlockOffen(blockId: SiteBlockId, payload?: SiteBlockPayload): boolean {
  return siteAsk<boolean>("siteBlockOffen", { blockId: HT(blockId), payload: HT(payload) });
}

/**
 * 3312o: Darf diese Adresse auf der Seite ein Link werden? Spiegel von
 * `siteLinkUrlGueltig` in `signaling-server/server.js` — dort ist der Riegel,
 * hier steht die Absage schon unter dem Feld, bevor etwas hinausgeht.
 */
export function siteLinkUrlGueltig(url: string): boolean {
  return siteAsk<boolean>("siteLinkUrlGueltig", { url: HT(url) });
}

/**
 * 3312ab: Aus dem, was ein Gründer als Einladung einfügt, die Form, die der
 * Server für „Haus beitreten" nimmt — oder `null`. Die App teilt Einladungen
 * als `https://aregoland.de/?invite=…`; auch das, die anderen Wurzel-Namen,
 * die `app.`-Namen und der blanke Kurzcode werden zu
 * `https://app.aregoland.eu/?invite=<KURZCODE>`. Spiegel von
 * `siteEinladungGueltig` in `signaling-server/server.js`: sechs Zeichen aus dem
 * Kurzcode-Alphabet — der lange Vor-Ort-Token eines Kinder-Hauses passt nicht.
 */
export function einladungsLinkNormal(eingabe: string): string | null {
  return siteAsk<string | null>("einladungsLinkNormal", { eingabe: HT(eingabe) }) ?? null;
}

/**
 * Trägt dieser Baustein überhaupt etwas? (Aufgabe 1435)
 *
 * Spiegel von `siteBlockHatInhalt` in `signaling-server/server.js` — dieselbe
 * Frage auf beiden Seiten. Hier entscheidet sie, was in der Zeile steht und ob
 * der Schalter überhaupt schalten darf; dort ist sie der Riegel.
 */
export function siteBlockHatInhalt(blockId: SiteBlockId, payload?: SiteBlockPayload): boolean {
  return siteAsk<boolean>("siteBlockHatInhalt", { blockId: HT(blockId), payload: HT(payload) });
}

/**
 * Braucht dieser Baustein eigenen Inhalt, bevor er öffentlich stehen darf?
 *
 * Nein bei `kopf`, `app`, `termine`, `dateien` — die tragen keinen eigenen Inhalt,
 * sondern sind reine Schalter für das, was im Haus schon freigegeben ist. Nein
 * beim `impressum` — es fällt auf den Schnappschuss aus dem Adress-Antrag
 * zurück und steht darum nie leer da. Ja bei allen anderen (**P16**).
 */
export function siteBlockBrauchtInhalt(blockId: SiteBlockId): boolean {
  return siteAsk<boolean>("siteBlockBrauchtInhalt", { blockId: HT(blockId) });
}

/**
 * Why a site call failed, as a stable code. The UI turns it into a sentence in
 * the user's language via {@link sitePublishErrorText} — the lib never carries
 * display text, so no language sees a hard-coded German reason.
 *
 * No `false` without a reason: the UI shows it as a refusal under the button
 * (0.1.56); a "does not work" without a reason is no answer (**P14**).
 */
export type SitePublishErrorCode =
  | "no_account"
  | "block_not_founder" | "impressum_locked"
  | "unknown_block" | "block_empty" | "link_invalid" | "invite_invalid" | "beitreten_incomplete"
  | "block_not_kept";

/** A failed site call. */
export interface SitePublishError {
  ok: false;
  code: SitePublishErrorCode;
}

/** The i18n key for an error code — all keys live under `spaces.sitePublishErr_<code>`. */
export function sitePublishErrorKey(code: SitePublishErrorCode): string {
  return `spaces.sitePublishErr_${code}`;
}

/** The refusal as a sentence in the active language. The one mapper every display site uses. */
export function sitePublishErrorText(t: TFunction, err: SitePublishError): string {
  return t(sitePublishErrorKey(err.code));
}

export type SitePublishFehler =
  | { ok: true }
  | SitePublishError;

/**
 * Setzt einen Baustein — Inhalt und an/aus in einem Zug.
 *
 * 3400cw: kept on the founder's devices (`space-site-store.ts`, pot
 * `house_site`) and handed to the house's node — not stored at our server
 * (its old copy went with 3400cy). The checks are the ones the server made,
 * under the same codes. Only a device of the house's registered founder
 * (3510ab: any of them) publishes; **P16** — what was not really kept counts
 * as not done.
 */
export async function publishSiteBlock(
  spaceId: string,
  blockId: SiteBlockId,
  enabled: boolean,
  payload: SiteBlockPayload,
): Promise<SitePublishFehler> {
  const me = hausIdentity(spaceId)?.deviceId;
  const out = await houseWishesAsync<{ answer: SitePublishFehler; entry?: SiteEntry }>(
    "publishSiteBlock",
    { spaceId: HT(spaceId), blockId: HT(blockId), enabled: HT(enabled), payload: HT(payload), me: HT(me) },
    SITE_RULES,
    (v) => siteEntryKept(v.entry),
  );
  if (!out.answer.ok) return out.answer;
  // 3400u: the house's page lies on its node — the changed page goes there.
  void import("@/app/lib/space-site-node").then((m) => m.publishSiteToNodes(spaceId)).catch(() => {});
  return out.answer;
}

/** Der Stand aller Bausteine, wie ihn nur der Gründer sieht. */
export interface SiteBlockStand {
  enabled: boolean;
  payload: SiteBlockPayload;
  updatedAt?: string;
}

/**
 * Reads the founder's OWN state of all blocks — including the switched-off ones
 * (task 1435) — plus the Impressum snapshot taken over from the old address
 * request. Since 3400cw the blocks lie on this device (`space-site-store.ts`);
 * since 3400cy nothing of them is asked at our server any more.
 */
export async function fetchSiteBlocks(
  spaceId: string,
): Promise<{
  blocks: Record<string, SiteBlockStand>;
  impressumSnapshot: SiteBlockPayload;
}> {
  return siteAsk("fetchSiteBlocks", { spaceId: HT(spaceId) });
}
