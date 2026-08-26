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
  impressum: { felder: { name: 200, address: 400, contact: 300, vertretung: 200, register: 200, ustid: 60 }, maxEintraege: 0 },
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
      default:
        return { ok: false, grund: "Der Server hat die Änderung nicht angenommen. Bitte versuch es noch einmal." };
    }
  } catch {
    return { ok: false, grund: "Keine Verbindung — die Änderung ist nicht angekommen." };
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
