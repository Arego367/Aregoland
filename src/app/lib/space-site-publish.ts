/**
 * Aregoland — die Bausteine der Haus-Webseite zum Server bringen
 * (Deckblatt 1421, Card 6.102).
 *
 * Zeile für Zeile das Muster von {@link broadcastPublicDownloads}: der GRÜNDER
 * schiebt, was er in der App ausdrücklich öffentlich gestellt hat, signiert an
 * den Server. Kein neues Verfahren, kein neuer Berechtigungs-Begriff.
 *
 * EIN BAUSTEIN JE AUFRUF, Voll-Ersatz für genau diesen einen. Nicht der ganze
 * Satz auf einmal: so bleibt jeder Rumpf klein (ein Rechtstext trägt schon
 * 20.000 Zeichen), und die Oberfläche arbeitet ohnehin Baustein für Baustein —
 * ein Schalter, ein Aufruf.
 *
 * WAS DABEI ÜBER DEN SERVER GEHT: genau der Text, den der Gründer für diesen
 * Baustein geschrieben hat, und ob der Baustein an ist. Das ist die
 * gewollt-öffentliche Ausnahme aus **S2**, dieselbe wie beim öffentlichen
 * Termin und der freigegebenen Datei — und der Gründer hat sie vorher in einem
 * Dialog Feld für Feld gesehen (**S6**).
 *
 * WAS NICHT: alles andere aus dem Haus. Räume, Chats, Mitglieder, die
 * Beschreibung. Nichts davon wird von hier aus mitgeschickt, und es gibt keinen
 * Vorgabewert, der etwas einschaltet (**P16**).
 */

import { loadIdentity, getSigningKey, type UserIdentity } from "@/app/auth/identity";
import { signData } from "@/app/auth/crypto";
import { loadSpaces } from "@/app/lib/spaces-domain";
import { signalingBaseUrl } from "@/app/lib/signal/base-url";

/**
 * Die festen Baustein-Kennungen. Spiegel von `SITE_BLOCKS` in
 * `signaling-server/server.js` — was hier steht, muss dort stehen und
 * umgekehrt; der Server weist alles andere mit `unknown_block` ab.
 */
export type SiteBlockId =
  | "kopf"
  | "impressum"
  | "willkommen"
  | "angebot"
  | "kontakt"
  | "news"
  | "termine"
  | "dateien"
  | "recht:datenschutz"
  | "recht:agb"
  | "recht:widerruf";

/** Die Zeichen-Obergrenzen je Feld — dieselben, die der Server durchsetzt. */
export const SITE_LIMITS: Record<SiteBlockId, { felder: Record<string, number>; maxEintraege: number }> = {
  kopf: { felder: {}, maxEintraege: 0 },
  // `ustid` trägt die ANGABE zur Umsatzsteuer, nicht nur eine Nummer: bei
  // kleinen Häusern ist das ein Satz („Kleinunternehmer nach § 19 UStG — keine
  // Umsatzsteuer-Identifikationsnummer"), und der ist länger als 60 Zeichen.
  impressum: { felder: { name: 200, address: 400, contact: 300, vertretung: 200, register: 200, ustid: 200 }, maxEintraege: 0 },
  willkommen: { felder: { heading: 120, text: 2_000 }, maxEintraege: 0 },
  angebot: { felder: { title: 120, text: 400 }, maxEintraege: 12 },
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
  items?: Array<{ title?: string; text?: string; date?: string }>;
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
 * Nein bei `kopf`, `termine`, `dateien` — die tragen keinen eigenen Inhalt,
 * sondern sind reine Schalter für das, was im Haus schon freigegeben ist. Nein
 * beim `impressum` — es fällt auf den Schnappschuss aus dem Adress-Antrag
 * zurück und steht darum nie leer da. Ja bei allen anderen (**P16**).
 */
export function siteBlockBrauchtInhalt(blockId: SiteBlockId): boolean {
  if (blockId === "impressum") return false;
  return Object.keys(SITE_LIMITS[blockId]?.felder ?? {}).length > 0;
}

/** Bin ich der eingetragene Gründer dieses Hauses? */
function amFounder(spaceId: string, identity: UserIdentity): boolean {
  const space = loadSpaces().find((s) => s.id === spaceId);
  return !!space && space.founderId === identity.deviceId;
}

/**
 * Warum es nicht geklappt hat — als Satz, den ein Mensch lesen kann.
 *
 * Kein `false` ohne Grund: die Oberfläche stellt ihn als Absage unter den Knopf
 * (0.1.56), und ein „geht nicht" ohne Grund ist keine Antwort (**P14**).
 */
export type SitePublishFehler =
  | { ok: true }
  | { ok: false; grund: string };

/**
 * Setzt einen Baustein — Inhalt und an/aus in einem Zug.
 *
 * Die Unterschrift deckt **auch** `enabled`: sonst könnte ein Zwischenglied den
 * Schalter umlegen, ohne die Unterschrift zu brechen.
 */
export async function publishSiteBlock(
  spaceId: string,
  blockId: SiteBlockId,
  enabled: boolean,
  payload: SiteBlockPayload,
): Promise<SitePublishFehler> {
  const identity = loadIdentity();
  if (!identity) return { ok: false, grund: "Kein Konto auf diesem Gerät." };
  if (!amFounder(spaceId, identity)) {
    return { ok: false, grund: "Nur der Gründer dieses Hauses kann die Webseite ändern." };
  }
  const base = signalingBaseUrl();
  if (!base) return { ok: false, grund: "Keine Verbindung zum Server." };

  const payloadJson = JSON.stringify(payload);
  const timestamp = Date.now();
  const flag = enabled ? 1 : 0;
  const canonical = `site-block|${spaceId}|${blockId}|${identity.deviceId}|${timestamp}|${flag}|${payloadJson}`;
  let signature: string;
  try {
    signature = await signData(getSigningKey(identity), canonical);
  } catch {
    return { ok: false, grund: "Dieses Gerät konnte nicht unterschreiben." };
  }

  try {
    const res = await fetch(`${base}/spaces/${encodeURIComponent(spaceId)}/site-block`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        block_id: blockId,
        enabled,
        payload_json: payloadJson,
        sender_id: identity.deviceId,
        signature,
        timestamp,
        public_key_jwk: identity.publicKeyJwk,
      }),
    });
    if (res.ok) return { ok: true };

    // **P16** — was nicht wirklich abgelegt wurde, gilt als nicht geschehen.
    // Jede Absage bekommt ihren eigenen Satz; „hat nicht geklappt" allein sagt
    // dem Gründer nicht, ob er warten, zahlen oder etwas kürzen muss.
    const fehler = (await res.json().catch(() => null)) as { error?: string } | null;
    switch (fehler?.error) {
      case "space_suspended":
        return { ok: false, grund: "Das Haus ist gerade gesperrt. Ausschalten geht trotzdem — Impressum ändern auch." };
      case "impressum_required":
        return { ok: false, grund: "Das Impressum lässt sich nicht abschalten: eine Seite ohne Verantwortlichen gibt es nicht (§ 5 DDG)." };
      case "not_founder":
        return { ok: false, grund: "Nur der Gründer dieses Hauses kann die Webseite ändern." };
      case "body_too_large":
        return { ok: false, grund: "Der Text ist zu lang für einen Zug. Kürze ihn und versuch es noch einmal." };
      case "unknown_block":
        return { ok: false, grund: "Diesen Baustein kennt der Server nicht — die App ist vermutlich älter als er." };
      case "block_empty":
        return { ok: false, grund: "Ohne Inhalt kann der Baustein nicht öffentlich stehen. Trag zuerst etwas ein." };
      default:
        return { ok: false, grund: "Der Server hat die Änderung nicht angenommen. Bitte versuch es noch einmal." };
    }
  } catch {
    return { ok: false, grund: "Keine Verbindung — die Änderung ist nicht angekommen." };
  }
}

/** Der Stand aller Bausteine, wie ihn nur der Gründer sieht. */
export interface SiteBlockStand {
  enabled: boolean;
  payload: SiteBlockPayload;
  updatedAt?: string;
}

/**
 * Liest den EIGENEN Stand aller Bausteine — auch der ausgeschalteten
 * (Aufgabe 1435).
 *
 * `/public-space/<kürzel>` zeigt, was ein Besucher sieht, und erwähnt einen
 * ausgeschalteten Baustein bewusst nicht einmal. Für die Einstellung reicht das
 * nicht: der Gründer muss den Text eines ausgeschalteten Bausteins bearbeiten
 * können, ohne ihn dabei blind zu überschreiben — und die Zeile muss sagen, was
 * darin liegt, statt „Noch nichts eingetragen" zu behaupten.
 *
 * `null` heißt: konnte nicht gelesen werden (kein Netz, älterer Server). Der
 * Aufrufer bleibt dann beim öffentlich sichtbaren Stand — weniger Wissen, aber
 * nie ein falsches (**P16**).
 */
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

export async function fetchSiteBlocks(
  spaceId: string,
): Promise<{
  blocks: Record<string, SiteBlockStand>;
  impressumSnapshot: SiteBlockPayload;
  adressen: HausAdresse[];
} | null> {
  const identity = loadIdentity();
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
): Promise<{ ok: true; slug: string } | { ok: false; grund: string }> {
  const identity = loadIdentity();
  if (!identity) return { ok: false, grund: "Kein Konto auf diesem Gerät." };
  const base = signalingBaseUrl();
  if (!base) return { ok: false, grund: "Keine Verbindung zum Server." };

  const timestamp = Date.now();
  const canonical = `site-activate|${spaceId}|${identity.deviceId}|${timestamp}`;
  let signature: string;
  try {
    signature = await signData(getSigningKey(identity), canonical);
  } catch {
    return { ok: false, grund: "Dieses Gerät konnte nicht unterschreiben." };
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
        return { ok: false, grund: "Trag zuerst dein Impressum ein — ohne Verantwortlichen darf die Seite nicht ins Netz (§ 5 DDG)." };
      case "not_public":
        return { ok: false, grund: "Dein Haus steht nicht im Verzeichnis. Stell es auf öffentlich, dann geht es." };
      case "not_space_founder":
        return { ok: false, grund: "Nur der Gründer dieses Hauses kann den Auftritt einschalten." };
      case "no_al_h_id":
        return { ok: false, grund: "Dein Haus hat noch keine Kennung. Öffne es einmal mit Internet, dann bekommt es eine." };
      default:
        return { ok: false, grund: "Der Server hat das Einschalten nicht angenommen. Bitte versuch es noch einmal." };
    }
  } catch {
    return { ok: false, grund: "Keine Verbindung — das Einschalten ist nicht angekommen." };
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
  | { ok: false; grund: string }
> {
  const identity = loadIdentity();
  if (!identity) return { ok: false, grund: "Kein Konto auf diesem Gerät." };
  const base = signalingBaseUrl();
  if (!base) return { ok: false, grund: "Keine Verbindung zum Server." };

  const timestamp = Date.now();
  const canonical = `site-renew|${spaceId}|${identity.deviceId}|${timestamp}|${abgeben ? 1 : 0}`;
  let signature: string;
  try {
    signature = await signData(getSigningKey(identity), canonical);
  } catch {
    return { ok: false, grund: "Dieses Gerät konnte nicht unterschreiben." };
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
        return { ok: false, grund: "Nur der Gründer dieses Hauses kann die Laufzeit ändern." };
      case "no_address":
        return { ok: false, grund: "Dieses Haus hat keine Adresse." };
      default:
        return { ok: false, grund: "Der Server hat die Verlängerung nicht angenommen. Bitte versuch es noch einmal." };
    }
  } catch {
    return { ok: false, grund: "Keine Verbindung — die Verlängerung ist nicht angekommen." };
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
  | { ok: false; grund: string };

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
  const identity = loadIdentity();
  if (!identity) return { ok: false, grund: "Kein Konto auf diesem Gerät." };
  const base = signalingBaseUrl();
  if (!base) return { ok: false, grund: "Keine Verbindung zum Server." };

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
    return { ok: false, grund: "Dieses Gerät konnte nicht unterschreiben." };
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
        return { ok: false, grund: "Dieses Gerät konnte sich nicht ausweisen. Melde dich neu an und versuch es noch einmal." };
      case "timestamp_skew":
        return { ok: false, grund: "Die Uhr dieses Geräts geht falsch. Stell sie richtig, dann geht es." };
      case "not_space_founder":
        return { ok: false, grund: "Nur der Gründer dieses Hauses kann Adressen eintragen." };
      case "too_many_domains":
        return {
          ok: false,
          grund: `Mehr als ${json.max ?? 10} eigene Adressen gehen nicht. Nimm eine ab, dann ist wieder Platz.`,
        };
      case "not_claimed":
        return { ok: false, grund: "Diese Adresse ist bei uns nicht eingetragen." };
      case "not_verified":
        return {
          ok: false,
          grund: "Der Eintrag steht bei deinem Anbieter noch nicht — oder er steht anders da. "
            + "Nach dem Eintragen dauert es oft Minuten, manchmal Stunden, bis er zu sehen ist. "
            + "Prüf ihn dort und versuch es später noch einmal.",
        };
      case "invalid_domain":
        if (json.reason === "reserved") {
          return { ok: false, grund: "Diese Adresse gehört zu Aregoland selbst. Bring eine eigene mit." };
        }
        if (json.reason === "taken") {
          return { ok: false, grund: "Diese Adresse ist schon einem anderen Haus zugeordnet." };
        }
        return {
          ok: false,
          grund: "Das ist keine Internet-Adresse, mit der wir etwas anfangen können. "
            + "Schreib sie ohne https:// und ohne Schrägstrich — zum Beispiel meinverein.de.",
        };
      default:
        return { ok: false, grund: "Der Server hat das nicht angenommen. Bitte versuch es noch einmal." };
    }
  } catch {
    return { ok: false, grund: "Keine Verbindung — es ist nichts angekommen." };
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
