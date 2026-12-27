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
// texts stay here. Since 5202at the table the forms read their lengths from
// (`SITE_LIMITS`, `siteOffenBausteine`) is the core's `siteLimits` as well.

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

/** Die Zeichen-Obergrenzen eines Bausteins — dieselben, die der Knoten durchsetzt. */
export interface SiteBlockLimits {
  felder: Record<string, number>;
  maxEintraege: number;
  /** 3312x: Felder eines Listen-Bausteins NEBEN der Liste (die Überschrift); allein kein Inhalt. */
  kopf?: Record<string, number>;
}

/** 5202at: the core's table (`siteLimits`, `core/src/cards/house/site.rs`), asked once. */
let table: { limits: Record<SiteBlockId, SiteBlockLimits>; open: SiteBlockId[] } | undefined;
const siteTable = () => (table ??= siteAsk<{ limits: Record<SiteBlockId, SiteBlockLimits>; open: SiteBlockId[] }>("siteLimits", {}));

/**
 * Die Zeichen-Obergrenzen je Feld und die Zahl der Einträge je Baustein, wie
 * die Formulare sie zeigen. Seit 5202at die Tabelle des Kerns (`site.rs`,
 * dort auch, warum `ustid` 200 Zeichen trägt); hier liest sie nur nach.
 */
export const SITE_LIMITS: Readonly<Record<SiteBlockId, SiteBlockLimits>> = new Proxy({} as Record<SiteBlockId, SiteBlockLimits>, {
  get: (_t, k) => Reflect.get(siteTable().limits, k),
  has: (_t, k) => Reflect.has(siteTable().limits, k),
  ownKeys: () => Reflect.ownKeys(siteTable().limits),
  getOwnPropertyDescriptor: (_t, k) => {
    const d = Reflect.getOwnPropertyDescriptor(siteTable().limits, k);
    return d ? { ...d, writable: false, configurable: true } : undefined;
  },
  set: () => false,
  defineProperty: () => false,
  deleteProperty: () => false,
});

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
 * Platz und darum keinen Schalter. Seit 5202at die Liste des Kerns.
 */
export function siteOffenBausteine(): readonly SiteBlockId[] {
  return siteTable().open;
}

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

/**
 * What stands in the Impressum: the founder's own block, an empty field filled
 * from the snapshot taken over from the old address request (1435).
 */
export function mergedImprint(own: SiteBlockPayload | undefined, snapshot: SiteBlockPayload | undefined): SiteBlockPayload {
  const merged: Record<string, unknown> = { ...(own ?? {}) };
  for (const [field, value] of Object.entries(snapshot ?? {})) {
    if (!String(merged[field] ?? "").trim()) merged[field] = value;
  }
  return merged as SiteBlockPayload;
}

/**
 * 7027c: name, postal address and contact stand in the Impressum — the same
 * three fields without which the node takes no page (§ 5 DDG,
 * daemon/public-page.js `cleanPage`). Until then nothing of the house is public.
 */
export function imprintComplete(imprint: SiteBlockPayload): boolean {
  const fields = imprint as Record<string, unknown>;
  return ["name", "address", "contact"].every((f) => !!String(fields[f] ?? "").trim());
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
