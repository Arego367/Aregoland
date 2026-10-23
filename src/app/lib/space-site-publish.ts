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
import type { UserIdentity } from "@/app/auth/identity";
import { loadSpaces } from "@/app/lib/spaces-domain";
import { isFounderDevice } from "@/app/lib/founder-acting";
import { checkSiteBlock, keepSiteBlock, readSiteBlocks, readSitePage } from "@/app/lib/space-site-store";
import type { TFunction } from "@/i18n/lookup";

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
  if (!SITE_OFFEN_BAUSTEINE.includes(blockId)) return false;
  return typeof payload?.open === "boolean" ? payload.open : blockId === "willkommen";
}

/**
 * 3312o: Darf diese Adresse auf der Seite ein Link werden? Spiegel von
 * `siteLinkUrlGueltig` in `signaling-server/server.js` — dort ist der Riegel,
 * hier steht die Absage schon unter dem Feld, bevor etwas hinausgeht.
 */
export function siteLinkUrlGueltig(url: string): boolean {
  if (url.length > 2_000) return false;
  let u: URL;
  try { u = new URL(url); } catch { return false; }
  return u.protocol === "https:" && !!u.hostname && !u.username && !u.password;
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
  const wert = eingabe.trim();
  const CODE = /^[A-HJ-NP-Z2-9]{6}$/;
  if (CODE.test(wert.toUpperCase())) return `https://app.aregoland.eu/?invite=${wert.toUpperCase()}`;
  let u: URL;
  try { u = new URL(wert); } catch { return null; }
  if (u.protocol !== "https:" || u.username || u.password || u.hash) return null;
  if (!/^(app\.)?aregoland\.(de|eu|com)$/.test(u.hostname) || (u.pathname !== "/" && u.pathname !== "")) return null;
  const keys = [...u.searchParams.keys()];
  const code = (u.searchParams.get("invite") ?? "").toUpperCase();
  if (keys.length !== 1 || !CODE.test(code)) return null;
  return `https://app.aregoland.eu/?invite=${code}`;
}

/**
 * Trägt dieser Baustein überhaupt etwas? (Aufgabe 1435)
 *
 * Spiegel von `siteBlockHatInhalt` in `signaling-server/server.js` — dieselbe
 * Frage auf beiden Seiten. Hier entscheidet sie, was in der Zeile steht und ob
 * der Schalter überhaupt schalten darf; dort ist sie der Riegel.
 */
export function siteBlockHatInhalt(blockId: SiteBlockId, payload?: SiteBlockPayload): boolean {
  const spec = SITE_LIMITS[blockId];
  if (!spec || !payload) return false;
  if (spec.maxEintraege > 0) return (payload.items?.length ?? 0) > 0;
  return Object.keys(spec.felder).some(
    (feld) => String((payload as Record<string, unknown>)[feld] ?? "").trim() !== "",
  );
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
  if (blockId === "impressum") return false;
  return Object.keys(SITE_LIMITS[blockId]?.felder ?? {}).length > 0;
}

/** Bin ich ein Gerät des eingetragenen Gründers dieses Hauses? (3510ab: jedes, nicht nur das eine.) */
function amFounder(spaceId: string, identity: UserIdentity): boolean {
  const space = loadSpaces().find((s) => s.id === spaceId);
  return isFounderDevice(space, identity);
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
 * under the same codes.
 */
export async function publishSiteBlock(
  spaceId: string,
  blockId: SiteBlockId,
  enabled: boolean,
  payload: SiteBlockPayload,
): Promise<SitePublishFehler> {
  const identity = hausIdentity(spaceId);
  if (!identity) return { ok: false, code: "no_account" };
  if (!amFounder(spaceId, identity)) {
    return { ok: false, code: "block_not_founder" };
  }
  const check = checkSiteBlock(blockId, enabled, payload);
  if (!check.ok) return { ok: false, code: check.code };
  // **P16** — what was not really kept counts as not done.
  if (!keepSiteBlock(spaceId, blockId, enabled, check.clean)) return { ok: false, code: "block_not_kept" };
  // 3400u: the house's page lies on its node — the changed page goes there.
  void import("@/app/lib/space-site-node").then((m) => m.publishSiteToNodes(spaceId)).catch(() => {});
  return { ok: true };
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
  return { blocks: readSiteBlocks(spaceId), impressumSnapshot: readSitePage(spaceId).impressumSnapshot ?? {} };
}
