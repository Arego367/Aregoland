/**
 * Aregoland — die Bausteine der Haus-Webseite (Deckblatt 1421, Card 6.102).
 *
 * Seit 3400cw liegen die Bausteine auf den Geräten des GRÜNDERS
 * (`space-site-store.ts`, Topf `house_site`) und gehen von dort an den Knoten
 * des Hauses (`space-site-node.ts`) — nicht mehr an unseren Server (Aras 3400q:
 * eine öffentliche Seite liegt nur beim Knoten des Gründers). Bis 3400cy geht
 * jeder Baustein zusätzlich an die alte Kopie beim Server, ohne dass deren
 * Antwort zählt; Adressen und Laufzeit liest diese Datei bis 3400cx/cy noch dort.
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
import { getSigningKey, type UserIdentity } from "@/app/auth/identity";
import { signData } from "@/app/auth/crypto";
import { loadSpaces } from "@/app/lib/spaces-domain";
import { isFounderDevice } from "@/app/lib/founder-acting";
import { signalingBaseUrl } from "@/app/lib/signal/base-url";
import { checkSiteBlock, keepSiteBlock, keepSitePage, readSiteBlocks, readSitePage, takeOverFromServer } from "@/app/lib/space-site-store";
import type { TFunction } from "@/i18n/lookup";

/**
 * Die festen Baustein-Kennungen. Spiegel von `SITE_BLOCKS` in
 * `signaling-server/server.js` — was hier steht, muss dort stehen und
 * umgekehrt; der Server weist alles andere mit `unknown_block` ab.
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

/** Die Zeichen-Obergrenzen je Feld — dieselben, die der Server durchsetzt. */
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
  // über calendar-broadcast und downloads-broadcast.
  termine: { felder: {}, maxEintraege: 0 },
  dateien: { felder: {}, maxEintraege: 0 },
  "recht:datenschutz": { felder: { text: 20_000 }, maxEintraege: 0 },
  "recht:agb": { felder: { text: 20_000 }, maxEintraege: 0 },
  "recht:widerruf": { felder: { text: 20_000 }, maxEintraege: 0 },
};

/**
 * Wie viele Tage vor dem Ablauf die App Bescheid sagt. Spiegel von
 * `SITE_WARN_DAYS` in `signaling-server/server.js`: im selben Abstand feuert
 * dort der Weckruf, der die App aufwachen lässt.
 *
 * **Der Weckruf IST die Nachricht nicht.** Er ist inhaltsfrei und soll es
 * bleiben — was der Gründer liest, entsteht auf seinem Gerät, in der
 * Webseite-Sektion. Also dort, wo er die Seite bestellt hat, und nirgends
 * sonst (Aras, 1421u: „Kein EMail, das soll in der App Informiert werden, da
 * wo es bestellt wird, nicht anderswo").
 */
export const SITE_WARN_DAYS = 30;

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
 * (0.1.56); a "does not work" without a reason is no answer (**P14**). Codes
 * that differ only by the action (`block_*`, `activate_*`, `renew_*`,
 * `domain_*`) keep the action-specific wording.
 */
export type SitePublishErrorCode =
  // shared by all calls
  | "no_account" | "no_server" | "sign_failed" | "timestamp_skew"
  // publishSiteBlock
  | "block_not_founder" | "impressum_locked"
  | "unknown_block" | "block_empty" | "link_invalid" | "invite_invalid" | "beitreten_incomplete"
  | "block_not_kept"
  // activateSite
  | "impressum_required" | "not_public" | "activate_not_founder" | "no_al_h_id"
  | "activate_rejected" | "activate_network"
  // renewSite
  | "renew_not_founder" | "no_address" | "renew_rejected" | "renew_network"
  // own domains (list / claim / verify / drop)
  | "auth_failed" | "domain_not_founder" | "too_many_domains" | "not_claimed"
  | "not_verified" | "domain_reserved" | "domain_taken" | "invalid_domain"
  | "domain_rejected" | "domain_network";

/** A failed site call: the code plus the values its sentence needs (`max` for `too_many_domains`). */
export interface SitePublishError {
  ok: false;
  code: SitePublishErrorCode;
  params?: { max: number };
}

/** The i18n key for an error code — all keys live under `spaces.sitePublishErr_<code>`. */
export function sitePublishErrorKey(code: SitePublishErrorCode): string {
  return `spaces.sitePublishErr_${code}`;
}

/** The refusal as a sentence in the active language. The one mapper every display site uses. */
export function sitePublishErrorText(t: TFunction, err: SitePublishError): string {
  return t(sitePublishErrorKey(err.code), err.params);
}

export type SitePublishFehler =
  | { ok: true }
  | SitePublishError;

/**
 * Setzt einen Baustein — Inhalt und an/aus in einem Zug.
 *
 * 3400cw: kept on the founder's devices (`space-site-store.ts`, pot
 * `house_site`) and handed to the house's node — no longer stored at our
 * server. The checks are the ones the server made, under the same codes.
 * Until 3400cy drops the server's copy, the same signed block still goes there
 * too, so an old `aregoland.eu/<kürzel>` page does not freeze before it goes
 * off; what the server answers decides nothing any more.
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
  void mirrorBlockToServer(spaceId, identity, blockId, enabled, check.clean);
  // 3400u: the house's page lies on its node — the changed page goes there.
  void import("@/app/lib/space-site-node").then((m) => m.publishSiteToNodes(spaceId)).catch(() => {});
  return { ok: true };
}

/** Until 3400cy: the same block, signed, to the server's old copy. Its answer is not read. */
async function mirrorBlockToServer(
  spaceId: string, identity: UserIdentity, blockId: SiteBlockId, enabled: boolean, clean: SiteBlockPayload,
): Promise<void> {
  const base = signalingBaseUrl();
  if (!base) return;
  const payloadJson = JSON.stringify(clean);
  const timestamp = Date.now();
  const canonical = `site-block|${spaceId}|${blockId}|${identity.deviceId}|${timestamp}|${enabled ? 1 : 0}|${payloadJson}`;
  try {
    const signature = await signData(getSigningKey(identity), canonical);
    await fetch(`${base}/spaces/${encodeURIComponent(spaceId)}/site-block`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        block_id: blockId, enabled, payload_json: payloadJson, sender_id: identity.deviceId,
        signature, timestamp, public_key_jwk: identity.publicKeyJwk,
      }),
    });
  } catch { /* the device holds the block; the old copy is on its way out */ }
}

/** Der Stand aller Bausteine, wie ihn nur der Gründer sieht. */
export interface SiteBlockStand {
  enabled: boolean;
  payload: SiteBlockPayload;
  updatedAt?: string;
}

/**
 * Eine Adresse, unter der ein Haus im Netz steht (Deckblatt 1545, [[6.111]]).
 *
 * Drei Sorten, und der Unterschied ist nicht Kosmetik: `al_h_id` bekommt jedes
 * Haus automatisch und kann sie nicht abwählen, `kuerzel` ist beantragt und
 * freigegeben, `domain` ist eine blanke Adresse.
 */
export interface HausAdresse {
  /** Das Kürzel unter `aregoland.eu/` — oder bei `domain` die Adresse selbst. */
  slug: string;
  art: "al_h_id" | "kuerzel" | "domain";
  ruhtSeit?: string | null;
  /**
   * Wann der Auftritt ausläuft. Steht an JEDER Adresse gleich — sie sind ein
   * Auftritt, nicht mehrere ([[6.111]]). Ein Haus ohne Antrag hat sonst keine
   * Quelle dafür: die Laufzeit hing bis 1545q allein am Adress-Antrag, und den
   * gibt es bei der automatischen Adresse nicht.
   */
  laeuftBis?: string | null;
}

/** Wie die Adresse einem Menschen hingeschrieben wird. */
export function adresseText(a: HausAdresse): string {
  return a.art === "domain" ? a.slug : `aregoland.eu/${a.slug}`;
}

/**
 * Reads the founder's OWN state of all blocks — including the switched-off ones
 * (task 1435) — plus the impressum snapshot and the addresses of the house.
 *
 * `/public-space/<slug>` shows what a visitor sees and deliberately does not
 * even mention a switched-off block. That is not enough for the settings: the
 * founder must be able to edit the text of a switched-off block without blindly
 * overwriting it, and the row must say what is in it instead of claiming
 * "nothing entered yet".
 *
 * `null` means: could not be read (no network, older server). The caller then
 * stays with the publicly visible state — less knowledge, but never wrong (**P16**).
 */
export async function fetchSiteBlocks(
  spaceId: string,
): Promise<{
  blocks: Record<string, SiteBlockStand>;
  impressumSnapshot: SiteBlockPayload;
  adressen: HausAdresse[];
} | null> {
  // 3400cw: the blocks come from this device. Our server is still asked for
  // the addresses (until 3400cx/cy) and — once per house — hands over the
  // blocks it holds (`takeOverFromServer`).
  const server = await readServerBlocks(spaceId);
  if (server) {
    const page = readSitePage(spaceId);
    if (!page.takenOver) {
      const adresse = server.adressen.find((a) => a.art === "kuerzel" && !a.ruhtSeit)
        ?? server.adressen.find((a) => a.art === "al_h_id" && !a.ruhtSeit);
      takeOverFromServer(spaceId, {
        blocks: server.blocks, impressumSnapshot: server.impressumSnapshot, slug: adresse ? adresse.slug.toLowerCase() : null,
      });
    }
    if (JSON.stringify(readSitePage(spaceId).adressen ?? []) !== JSON.stringify(server.adressen)) {
      keepSitePage(spaceId, { adressen: server.adressen });
    }
  }
  const page = readSitePage(spaceId);
  const blocks = readSiteBlocks(spaceId);
  // Nothing here and the server not reachable: say „could not be read“, not „empty“ (**P16**).
  if (!server && !page.takenOver && Object.keys(blocks).length === 0) return null;
  return {
    blocks,
    impressumSnapshot: page.impressumSnapshot ?? server?.impressumSnapshot ?? {},
    adressen: server?.adressen ?? (page.adressen ?? []).filter((a): a is HausAdresse =>
      a.art === "al_h_id" || a.art === "kuerzel" || a.art === "domain"),
  };
}

/** What our server still holds for the founder (until 3400cy). */
async function readServerBlocks(
  spaceId: string,
): Promise<{
  blocks: Record<string, SiteBlockStand>;
  impressumSnapshot: SiteBlockPayload;
  adressen: HausAdresse[];
} | null> {
  const identity = hausIdentity(spaceId);
  if (!identity) return null;
  const base = signalingBaseUrl();
  if (!base) return null;

  const timestamp = Date.now();
  const canonical = `site-blocks-read|${spaceId}|${identity.deviceId}|${timestamp}`;
  let signature: string;
  try {
    signature = await signData(getSigningKey(identity), canonical);
  } catch {
    return null;
  }

  try {
    const res = await fetch(`${base}/spaces/${encodeURIComponent(spaceId)}/site-blocks`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sender_id: identity.deviceId,
        signature,
        timestamp,
        public_key_jwk: identity.publicKeyJwk,
      }),
    });
    if (!res.ok) return null;
    const json = (await res.json().catch(() => null)) as {
      ok?: boolean;
      blocks?: Record<string, { enabled?: boolean; payload?: SiteBlockPayload; updated_at?: string }>;
      impressum_snapshot?: SiteBlockPayload;
      addresses?: { slug?: string; art?: string; ruht_seit?: string | null; laeuft_bis?: string | null }[];
    } | null;
    if (!json?.ok || !json.blocks) return null;

    const blocks: Record<string, SiteBlockStand> = {};
    for (const [id, eintrag] of Object.entries(json.blocks)) {
      blocks[id] = {
        enabled: eintrag?.enabled === true,
        payload: (eintrag?.payload ?? {}) as SiteBlockPayload,
        updatedAt: eintrag?.updated_at,
      };
    }
    // Eine Adresse ohne Kürzel ist keine — und eine unbekannte Sorte wird nicht
    // geraten, sondern weggelassen: lieber eine Adresse zu wenig anzeigen als
    // eine falsche. Ein Haus ohne Auftritt hat hier schlicht eine leere Liste.
    const adressen: HausAdresse[] = (json.addresses ?? [])
      .filter((a): a is { slug: string; art: string; ruht_seit?: string | null; laeuft_bis?: string | null } =>
        typeof a?.slug === "string" && a.slug.length > 0
        && (a.art === "al_h_id" || a.art === "kuerzel" || a.art === "domain"))
      .map((a) => ({
        slug: a.slug,
        art: a.art as HausAdresse["art"],
        ruhtSeit: a.ruht_seit ?? null,
        laeuftBis: a.laeuft_bis ?? null,
      }));
    return { blocks, impressumSnapshot: json.impressum_snapshot ?? {}, adressen };
  } catch {
    return null;
  }
}

/**
 * Den Webauftritt EINSCHALTEN (Deckblatt 1545q, [[6.111]]).
 *
 * Damit bekommt das Haus seine automatische Adresse `aregoland.eu/<AL-H-ID>` —
 * ohne Antrag und ohne Handgriff von uns. Aras: „das jedem haus zuweisen
 * automatisch, wenn er einen Online auftritt haben will."
 *
 * **Warum es diese Funktion überhaupt braucht:** Der Server konnte das schon
 * (`POST /spaces/:id/site-activate`), die App rief es nur nirgends auf — der
 * Weg war also gebaut und unerreichbar, und das ist halb gebaut (**P5**).
 *
 * Die Absagen tragen ihren Grund mit, weil der Gründer sonst vor einem „geht
 * nicht" ohne Grund steht (**P14**). Jede sagt auch, wer sie auflösen kann: das
 * Impressum und die Sichtbarkeit stellt er selbst, die fehlende Kennung nicht.
 */
export async function activateSite(
  spaceId: string,
): Promise<{ ok: true; slug: string } | SitePublishError> {
  const identity = hausIdentity(spaceId);
  if (!identity) return { ok: false, code: "no_account" };
  const base = signalingBaseUrl();
  if (!base) return { ok: false, code: "no_server" };

  const timestamp = Date.now();
  const canonical = `site-activate|${spaceId}|${identity.deviceId}|${timestamp}`;
  let signature: string;
  try {
    signature = await signData(getSigningKey(identity), canonical);
  } catch {
    return { ok: false, code: "sign_failed" };
  }

  try {
    const res = await fetch(`${base}/spaces/${encodeURIComponent(spaceId)}/site-activate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sender_id: identity.deviceId,
        signature,
        timestamp,
        public_key_jwk: identity.publicKeyJwk,
      }),
    });
    const json = (await res.json().catch(() => null)) as
      { ok?: boolean; slug?: string; error?: string } | null;
    if (res.ok && json?.ok && json.slug) return { ok: true, slug: json.slug };
    switch (json?.error) {
      case "impressum_required":
        return { ok: false, code: "impressum_required" };
      case "not_public":
        return { ok: false, code: "not_public" };
      case "not_space_founder":
        return { ok: false, code: "activate_not_founder" };
      case "no_al_h_id":
        return { ok: false, code: "no_al_h_id" };
      case "timestamp_skew":
        return { ok: false, code: "timestamp_skew" };
      default:
        return { ok: false, code: "activate_rejected" };
    }
  } catch {
    return { ok: false, code: "activate_network" };
  }
}

/**
 * Die Laufzeit der Webseite neu setzen — und eine ruhende Seite dabei wecken.
 *
 * EIN Weg für beides, weil es dieselbe Sache ist. Solange die Adresse
 * reserviert ist, ist der Weg zurück ein einziger Druck; einen neuen Antrag
 * braucht es nie.
 */
export async function renewSite(
  spaceId: string,
  /** true = die Seite ABGEBEN statt verlängern. Deckt die Unterschrift mit. */
  abgeben = false,
): Promise<
  | { ok: true; laeuftBis?: string; aufgeweckt?: boolean; abgegeben?: boolean }
  | SitePublishError
> {
  const identity = hausIdentity(spaceId);
  if (!identity) return { ok: false, code: "no_account" };
  const base = signalingBaseUrl();
  if (!base) return { ok: false, code: "no_server" };

  const timestamp = Date.now();
  const canonical = `site-renew|${spaceId}|${identity.deviceId}|${timestamp}|${abgeben ? 1 : 0}`;
  let signature: string;
  try {
    signature = await signData(getSigningKey(identity), canonical);
  } catch {
    return { ok: false, code: "sign_failed" };
  }

  try {
    const res = await fetch(`${base}/spaces/${encodeURIComponent(spaceId)}/site-renew`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sender_id: identity.deviceId,
        signature,
        timestamp,
        abgeben,
        public_key_jwk: identity.publicKeyJwk,
      }),
    });
    const json = (await res.json().catch(() => null)) as
      { ok?: boolean; laeuft_bis?: string; aufgeweckt?: boolean; abgegeben?: boolean; error?: string } | null;
    if (res.ok && json?.ok) {
      if (json.abgegeben) return { ok: true, abgegeben: true };
      if (json.laeuft_bis) return { ok: true, laeuftBis: json.laeuft_bis, aufgeweckt: !!json.aufgeweckt };
    }
    switch (json?.error) {
      case "not_founder":
        return { ok: false, code: "renew_not_founder" };
      case "no_address":
        return { ok: false, code: "no_address" };
      case "timestamp_skew":
        return { ok: false, code: "timestamp_skew" };
      default:
        return { ok: false, code: "renew_rejected" };
    }
  } catch {
    return { ok: false, code: "renew_network" };
  }
}

// ── Eine eigene Adresse mitbringen (Deckblatt 1545j/1545aq, [[6.111]]) ───────
//
// Aras, 1545h: „er kann gerne eine von uns wünschen … und eigene mitbringen".
// Der Server kann den ganzen Weg seit 1545j — eintragen, nachweisen, auflisten,
// abnehmen. Aufgerufen hat ihn nur der Prüflauf: `domain-claim` stand im ganzen
// Baum in genau zwei Dateien, `server.js` und `antrag-kennung.smoke.mjs`. Das
// ist dieselbe Form wie bei `site-activate` vor 1545q — gebaut, grün geprüft,
// und für keinen Menschen erreichbar (**P5**).
//
// Der Weg des Gründers: eintragen → den Eintrag beim eigenen Adress-Anbieter
// setzen → nachweisen → warten, bis der Abgleich sie ausliefert. Die drei
// Zustände sind verschieden und werden verschieden angeschrieben; „nachgewiesen"
// ist ausdrücklich noch nicht „steht im Netz" (**P16**).

/**
 * Eine eigene Adresse, die ein Haus mitgebracht hat.
 *
 * **Nicht dasselbe wie {@link HausAdresse}.** Dort steht, was ein Haus WIRKLICH
 * hat — hier, was es eingetragen hat. Zwischen beidem liegen der Nachweis und
 * der Abgleich auf dem Wirt; eine Zeile hier heißt noch nicht, dass unter der
 * Adresse etwas steht.
 */
export interface EigeneAdresse {
  /** Die Adresse selbst, klein geschrieben — `meinverein.de`. */
  domain: string;
  /** Name des Eintrags beim Adress-Anbieter (TXT), zum Abschreiben. */
  recordName: string;
  /** Wert des Eintrags. Wechselt nicht mehr, sobald er einmal steht. */
  recordValue: string;
  /** Wann der Nachweis getragen hat. `null` = noch nicht nachgewiesen. */
  verifiedAt: string | null;
}

/** Die vier Wege. Der Server liest sie aus dem Pfad UND aus der Unterschrift. */
type DomainHandlung = "list" | "claim" | "verify" | "drop";

const DOMAIN_PFAD: Record<DomainHandlung, string> = {
  list: "domains", claim: "domain-claim", verify: "domain-verify", drop: "domain-drop",
};

export type EigeneAdressenAntwort =
  | { ok: true; adressen: EigeneAdresse[] }
  | SitePublishError;

/**
 * Der eine Aufruf für alle vier Wege.
 *
 * **Warum EINE Stelle und nicht vier:** Rumpf, Unterschrift und die Liste der
 * Absagen sind bei allen vieren wortgleich — vier Kopien liefen auseinander,
 * und die Abweichung sähe man erst an dem Gründer, bei dem der eine Weg eine
 * Absage erklärt und der andere nur „hat nicht geklappt" sagt. Der Server hat
 * dieselbe Entscheidung getroffen (ein Zweig für alle vier), und
 * `sorgeFuerAlHAdresse` steht aus demselben Grund an einer Stelle (1545t).
 *
 * **Die Unterschrift deckt die Adresse UND die Handlung mit.** Ohne beides
 * könnte ein Zwischenglied einer gültigen Anfrage eine andere Adresse
 * unterschieben oder aus einem Eintragen ein Entfernen machen. Der kanonische
 * String muss darum zeichengenau der des Servers sein — er rechnet
 * `space-domain|<handlung>|<haus>|<adresse>|<gerät>|<zeit>` nach.
 */
async function eigeneAdressenRuf(
  spaceId: string,
  handlung: DomainHandlung,
  /** Beim Auflisten leer — der Server liest dort ebenfalls den leeren String. */
  domain = "",
): Promise<EigeneAdressenAntwort> {
  const identity = hausIdentity(spaceId);
  if (!identity) return { ok: false, code: "no_account" };
  const base = signalingBaseUrl();
  if (!base) return { ok: false, code: "no_server" };

  // Klein und ohne Rand, genau wie der Server es liest. Sonst trägt die
  // Unterschrift über dem getippten Text und der Server rechnet über dem
  // gestutzten nach — die Absage hieße dann `invalid_signature`, und das ist
  // ein Grund, der mit der Sache nichts zu tun hat.
  const sauber = domain.toLowerCase().trim();
  const timestamp = Date.now();
  const canonical = `space-domain|${handlung}|${spaceId}|${sauber}|${identity.deviceId}|${timestamp}`;
  let signature: string;
  try {
    signature = await signData(getSigningKey(identity), canonical);
  } catch {
    return { ok: false, code: "sign_failed" };
  }

  try {
    const res = await fetch(
      `${base}/spaces/${encodeURIComponent(spaceId)}/${DOMAIN_PFAD[handlung]}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sender_id: identity.deviceId,
          signature,
          timestamp,
          public_key_jwk: identity.publicKeyJwk,
          domain: sauber,
        }),
      },
    );
    const json = (await res.json().catch(() => null)) as {
      ok?: boolean; error?: string; reason?: string; max?: number;
      domains?: { domain?: string; record_name?: string; record_value?: string; verified_at?: string | null }[];
    } | null;
    if (res.ok && json?.ok) {
      // Eine Zeile ohne Adresse oder ohne Beleg ist keine — sie wegzulassen ist
      // weniger Wissen, aber nie ein falsches (**P16**). Angezeigt würde sie
      // sonst als „eingetragen" mit leerem Eintrag zum Abschreiben.
      const adressen: EigeneAdresse[] = (json.domains ?? [])
        .filter((d): d is { domain: string; record_name: string; record_value: string; verified_at?: string | null } =>
          typeof d?.domain === "string" && d.domain.length > 0
          && typeof d?.record_name === "string" && d.record_name.length > 0
          && typeof d?.record_value === "string" && d.record_value.length > 0)
        .map((d) => ({
          domain: d.domain,
          recordName: d.record_name,
          recordValue: d.record_value,
          verifiedAt: d.verified_at ?? null,
        }));
      return { ok: true, adressen };
    }

    // **P14** — jede Absage trägt ihren Grund UND sagt, wer ihn auflösen kann.
    // Der wichtigste ist `not_verified`: er ist kein Fehler, sondern eine
    // Wartezeit, und der Gründer löst ihn bei seinem Anbieter, nicht bei uns.
    switch (json?.error) {
      case "signature_required":
      case "invalid_signature":
        return { ok: false, code: "auth_failed" };
      case "timestamp_skew":
        return { ok: false, code: "timestamp_skew" };
      case "not_space_founder":
        return { ok: false, code: "domain_not_founder" };
      case "too_many_domains":
        return { ok: false, code: "too_many_domains", params: { max: json.max ?? 10 } };
      case "not_claimed":
        return { ok: false, code: "not_claimed" };
      case "not_verified":
        return { ok: false, code: "not_verified" };
      case "invalid_domain":
        if (json.reason === "reserved") return { ok: false, code: "domain_reserved" };
        if (json.reason === "taken") return { ok: false, code: "domain_taken" };
        return { ok: false, code: "invalid_domain" };
      default:
        return { ok: false, code: "domain_rejected" };
    }
  } catch {
    return { ok: false, code: "domain_network" };
  }
}

/** Welche eigenen Adressen dieses Haus eingetragen hat. */
export function fetchEigeneAdressen(spaceId: string): Promise<EigeneAdressenAntwort> {
  return eigeneAdressenRuf(spaceId, "list");
}

/**
 * Eine eigene Adresse eintragen. Danach steht der Eintrag bereit, den der
 * Gründer bei seinem Adress-Anbieter setzt — ausgeliefert wird noch nichts.
 *
 * Ein zweiter Druck auf dieselbe Adresse ist folgenlos und wechselt den Beleg
 * NICHT: der Gründer hat ihn womöglich schon eingetragen, und ein frischer
 * machte den gerade gesetzten Eintrag still wertlos.
 */
export function claimEigeneAdresse(spaceId: string, domain: string): Promise<EigeneAdressenAntwort> {
  return eigeneAdressenRuf(spaceId, "claim", domain);
}

/**
 * Nachweisen, dass die Adresse dem Haus gehört — der Server sieht beim
 * Adress-Anbieter nach, ob der Eintrag dort steht.
 *
 * Gelingt es, ist die Adresse **nachgewiesen, aber noch nicht im Netz**: der
 * Abgleich auf dem Wirt holt danach ihr Zertifikat und stellt sie hin.
 */
export function verifyEigeneAdresse(spaceId: string, domain: string): Promise<EigeneAdressenAntwort> {
  return eigeneAdressenRuf(spaceId, "verify", domain);
}

/**
 * Die Adresse wieder abnehmen. Ab da wird nichts mehr unter ihr ausgeliefert
 * und ihr Zertifikat wird abgeräumt (**R6**) — das Haus selbst bleibt.
 */
export function dropEigeneAdresse(spaceId: string, domain: string): Promise<EigeneAdressenAntwort> {
  return eigeneAdressenRuf(spaceId, "drop", domain);
}
