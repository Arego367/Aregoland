/**
 * Der EINE Leser für gescannte Codes (1349g).
 *
 * Bis hierher lag diese Klassifizierung IN `QRCodeScreen.tsx` und gehörte damit
 * einem einzigen Bildschirm. Vier weitere Stellen scannten daneben mit eigener,
 * viel schmalerer Logik: „ist das mein Typ? nein → nichts tun". Wer den
 * richtigen Code vor den falschen Scanner hielt, bekam nichts und erfuhr nicht
 * warum — ein „geht nicht" ohne Grund, in seiner schärfsten Form, weil nicht
 * einmal eine Absage kam (**P14**, Befund des Testers 1349d). Und ein Scanner,
 * der nur eine Sorte annimmt, ist ein fertiger Ablauf statt eines Werkzeugs
 * (**P9**).
 *
 * Jetzt liest jede Stelle mit derselben Funktion. Was eine Stelle mit dem
 * Ergebnis TUT, bleibt ihre Sache — **erkennen ist nicht handeln**: wo der
 * Zusammenhang bekannt ist (Haus → Beitreten), darf sie den passenden Typ
 * bevorzugen und sofort damit weitermachen. Schweigen darf sie nie.
 *
 * ## Die Familien, die hier zusammenkommen
 *
 * **Gestempelt** (`AG1<t>:`, `arego-code.ts`) — Kontakt, Gerät, Haus, Kind.
 * Das ist das Ordnungssystem aus 582a, und neue eigene Codes reihen sich dort
 * ein.
 *
 * **Zwei eigene Codes stehen absichtlich daneben**, und das bleibt so:
 *  - Der **Design-Code** ist eine Web-Adresse (`https://app.aregoland.eu/?theme=AT1…`),
 *    damit auch eine fremde Kamera-App etwas damit anfangen kann.
 *  - Der **Überweisungs-Code** ist ein GiroCode/EPC (`epc-code.ts`), damit eine
 *    Bank-App ihn lesen kann.
 *  Beiden ein `AG1`-Präfix zu verpassen wäre das Gegenteil von **A13** —
 *  Standards übernehmen, nicht neu erfinden. **Der Scanner lernt sie, nicht
 *  umgekehrt.**
 *
 * **Alt-Formate ohne Stempel** (bares base64, barer Kurzcode) fängt die
 * tolerante Erkennung am Ende — ein Gerät mit älterer App zeigt sie weiter.
 */

import type { BarcodeRead } from "./barcode-decode";
import { parseAregoCode, aregoCodeType } from "@/app/lib/arego-code";
import { parseDeviceAddQrPayload, type DeviceAddQr } from "@/app/lib/device-pairing";
import { decodeChildLinkPayload } from "@/app/auth/identity";
import { decodePayload, redeemShortCode, isShortCode, splitContactQrBody, type ContactSharePayload } from "@/app/auth/share";
import { decodeThemeShare, THEME_SHARE_PREFIX } from "@/app/lib/theme";
import { parseEpcPayload, type EpcTransfer } from "@/app/lib/epc-code";
import { whenCards } from "@/app/lib/core/app-core";
import type { ThemeConfig } from "@/app/lib/theme";

/**
 * Was hinter einem gescannten Code steckt.
 *
 * Die Namen sind die **Sache**, nicht der Ort: `space-invite` heißt „eine
 * Haus-Einladung", egal wer gerade scannt. Erst der Aufrufer entscheidet, ob
 * das hier und jetzt das Erwartete ist.
 */
export type ScanResult =
  | { type: "device"; target: DeviceAddQr }
  /**
   * 1349e: `inPerson` heißt „dieser Code kam aus einem QR, der einen
   * Anwesenheits-Nachweis trug, und der Server hat ihn anerkannt". Nur dann
   * standen die beiden wirklich voreinander — und nur dann darf der Kontakt
   * durch die Mauer aus 2.5.1a. Ein alter QR ohne Nachweis ist hier `false`.
   */
  | { type: "contact"; payload: ContactSharePayload; inPerson: boolean }
  | { type: "child-link"; parentId: string; ticket: string }
  | { type: "recovery" }
  | { type: "space-invite"; raw: string; spaceName: string }
  /** 1349g: Der Design-Code. `raw` ist der Roh-Scan, damit ihn eine Stelle unverändert weiterreichen kann. */
  | { type: "theme"; config: ThemeConfig; raw: string }
  /** 1349g: Ein Überweisungs-Code (GiroCode/EPC) — unserer oder ein fremder. */
  | { type: "payment"; transfer: EpcTransfer }
  | { type: "link"; url: string }
  /**
   * 597: A 2FA code — `otpauth://` (one account, shown by a service when 2FA
   * is switched on) or `otpauth-migration://` (Google Authenticator's
   * transfer). `raw` carries the secret: only the vault reads it
   * (`lib/passwords/otpauth.ts`); everywhere else the kind is named, never
   * the content shown.
   */
  | { type: "otp"; raw: string }
  /**
   * 597am: a browser extension asking to become a vault device (`AG1v`). Its
   * own kind on purpose — never `device`, which would hand it the whole
   * account. Only the device page's „Gerät hinzufügen" pairs it
   * (`lib/passwords/vault-pairing.ts`).
   */
  | { type: "vault-device"; raw: string }
  /**
   * 1349e: Ein abgewiesener eigener Code ist NICHT dasselbe wie ein fremder.
   * Vorher wurde beides zu „unknown" samt Roh-Text — der Mensch sah
   * `AG1c:AB2CD3` auf dem Schirm und keinen Grund (**P14**, Befund 1349d).
   */
  | { type: "contact-failed"; reason: "not-found" | "in-person-only" | "blocked" | "offline" | "retry-later" }
  | { type: "unknown"; raw: string }
  /**
   * 597bf: a 1D barcode (a customer card) — only from a scanner in barcode mode
   * (`useCodeScanner({ reads: "barcode" })`); `classifyScan` never makes one.
   */
  | { type: "barcode"; read: BarcodeRead };

/** Die Typen, auf die sich eine Stelle als „das ist meins" berufen kann. */
export type ScanKind = ScanResult["type"];

function tryDecodeBase64Json(raw: string): Record<string, unknown> | null {
  try {
    const binary = atob(raw);
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    const obj = JSON.parse(new TextDecoder().decode(bytes));
    return typeof obj === "object" && obj !== null ? (obj as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * 1349g — Trägt dieser Text WIRKLICH einen Aregoland-Design-Code?
 *
 * `decodeThemeShare` sucht `AT1` plus zehn Ziffern **irgendwo** im Text, damit
 * Einfügen und Scannen gleich funktionieren. Für den Scanner ist das zu weit:
 * eine beliebige fremde Web-Adresse, in der zufällig `AT1234567890` vorkommt,
 * risse sonst einen Design-Dialog auf. Darum zusätzlich diese Frage — der Text
 * muss entweder MIT dem Code beginnen oder ihn als `theme`-Parameter tragen.
 *
 * Fail-closed in die harmlose Richtung: im Zweifel ist es kein Design-Code,
 * und dann bleibt es eine ganz normale Web-Adresse.
 */
function looksLikeThemeCarrier(trimmed: string): boolean {
  if (trimmed.toUpperCase().startsWith(THEME_SHARE_PREFIX)) return true;
  try {
    const url = new URL(trimmed);
    return (url.searchParams.get("theme") ?? "").toUpperCase().startsWith(THEME_SHARE_PREFIX);
  } catch {
    return false;
  }
}

/**
 * Der synchrone Teil. Alles, was ohne Krypto und ohne Server entschieden werden
 * kann. Wird von {@link classifyScanAsync} aufgerufen — direkt braucht ihn
 * niemand.
 */
function classifyScan(raw: string): ScanResult {
  let trimmed = raw.trim();

  // 0. Einheitliches Typ-Kennzeichen (582c/599i): trägt der Code ein AG1-Präfix,
  //    typgerecht behandeln. Haus-Codes (AG1s) und Kind-Codes (AG1k) werden hier
  //    direkt erkannt; ein Kontakt-Code (AG1c) trägt den Kurzcode und ist in
  //    classifyScanAsync schon abgehandelt — hier kommt nur noch die ALTE
  //    Gestalt an (voller base64-Payload, siehe dort). Geräte-Codes (AG1d)
  //    brauchen async-Krypto und werden ebenfalls vorher abgefangen.
  const arego = parseAregoCode(trimmed);
  if (arego?.type === "vault") return { type: "vault-device", raw: trimmed };
  if (arego?.type === "space") {
    // 599i: Haus-Einladung (AG1s). Der Rumpf ist der Kurzcode (neu) oder ein
    // base64-Payload (alt) — beide löst SpacesScreen über joinFromCode
    // (Kurzcode-Lookup → Base64-Fallback). Hier nur erkennen + ggf. Haus-Namen ziehen.
    const body = arego.body.trim();
    const obj = tryDecodeBase64Json(body);
    const spaceName = obj && obj.type === "space-invite" && typeof obj.spaceName === "string" ? obj.spaceName : "";
    return { type: "space-invite", raw: body, spaceName };
  }
  if (arego?.type === "contact") trimmed = arego.body.trim();
  // Kind-Codes (AG1k) trägt decodeChildLinkPayload selbst ab (siehe unten).

  // 1. child-link: gestempelter `AG1k:<kennung>.<einmal-teil>`. Seit 1357 ist der
  //    Einmal-Teil Pflicht — eine bar getippte Kennung und ein Code ohne Teil
  //    ergeben hier nichts mehr (`decodeChildLinkPayload`).
  const childLink = decodeChildLinkPayload(trimmed);
  if (childLink) return { type: "child-link", parentId: childLink.parentId, ticket: childLink.ticket };

  // 2. Base64+JSON-Familie: einmal dekodieren und nach Form unterscheiden
  const obj = tryDecodeBase64Json(trimmed);
  if (obj) {
    // Old backup QR (the backup tab that printed it is gone, 577f). Nothing
    // redeems it anymore, but it is still recognised on purpose: as "unknown"
    // its raw content — a private key — would be shown on screen (2942k).
    if (typeof obj.privateKeyJwk === "object" && obj.privateKeyJwk !== null) {
      return { type: "recovery" };
    }
    // 328d: Haus-Einladung (space-invite-Payload). Der Beitritt selbst läuft in
    // SpacesScreen — hier nur erkennen und den Haus-Namen für die Karte ziehen.
    if (obj.type === "space-invite") {
      return { type: "space-invite", raw: trimmed, spaceName: typeof obj.spaceName === "string" ? obj.spaceName : "" };
    }
    // Ein voll ausgeschriebenes Payload (alter QR, Teilen-Link) trägt keinen
    // Anwesenheits-Nachweis — es ist selbst-enthaltend und damit genau das
    // Weiterreichbare, das der Nachweis ausschließen soll. `inPerson: false`.
    const contact = decodePayload(trimmed);
    if (contact && contact.deviceId) return { type: "contact", payload: contact, inPerson: false };
  }

  // 3. Überweisungs-Code (GiroCode/EPC, 1349g). Steht VOR der Web-Adresse, ist
  //    aber ohnehin überschneidungsfrei — ein EPC-Text beginnt mit `BCD`.
  const transfer = parseEpcPayload(trimmed);
  if (transfer) return { type: "payment", transfer };

  // 4. Design-Code (1349g). Steht VOR der Web-Adressen-Regel — sonst bliebe er
  //    für immer ein „Link öffnen", und bei ausgeschaltetem „Links erlauben"
  //    gäbe es gar keinen Weg zu ihm. Er führt auch nirgendwohin nach draußen:
  //    übernommen wird rein lokal.
  if (looksLikeThemeCarrier(trimmed)) {
    const config = decodeThemeShare(trimmed);
    if (config) return { type: "theme", config, raw: trimmed };
  }

  // 5. 2FA-Code (597) — ein eigenes Schema, überschneidet sich mit nichts davor.
  if (/^otpauth(-migration)?:\/\//i.test(trimmed)) return { type: "otp", raw: trimmed };

  // 6. Web-Adresse
  if (/^https?:\/\//i.test(trimmed)) return { type: "link", url: trimmed };

  // 7. Alles andere
  return { type: "unknown", raw: trimmed };
}

/**
 * Liest einen gescannten Code und sagt, was er ist.
 *
 * Async aus zwei Gründen: ein Geräte-Code (`AG1d`) muss seine
 * Selbst-Zertifizierung nachrechnen (Krypto), und ein Kontakt-Kurzcode wird
 * beim Server eingelöst.
 *
 * **Wirft nie.** Jeder Ausgang ist ein `ScanResult` — auch der Fehlschlag. Das
 * ist der ganze Punkt: eine geworfene Ausnahme wäre wieder ein stummes Nein.
 */
export async function classifyScanAsync(raw: string): Promise<ScanResult> {
  // 2943: „Wirft nie" war eine Behauptung — Geräte-Prüfung und Einlösen konnten
  // werfen. Jetzt hält es dieser Rahmen.
  try {
    return await classifyScanAsyncInner(raw);
  } catch {
    return { type: "unknown", raw: raw.trim() };
  }
}

async function classifyScanAsyncInner(raw: string): Promise<ScanResult> {
  const trimmed = raw.trim();
  if (aregoCodeType(trimmed) === "device") {
    const target = await parseDeviceAddQrPayload(trimmed);
    return target ? { type: "device", target } : { type: "unknown", raw: trimmed };
  }
  // 599f/1349e: Der Kontakt-QR trägt den 6-Zeichen-Kurzcode und daneben den
  // Anwesenheits-Nachweis (`<code>.<nachweis>`). Der Nachweis geht als Kopfzeile
  // mit; ER unterscheidet diesen Aufruf vom getippten Code und entscheidet, ob
  // Stufe 0 oder 16 gilt.
  //
  // 1349g — **Ein Stempel, eine Bedeutung.** `AG1c` heißt seit 599f: Kurzcode,
  // sonst nichts. Erzeugt wird auch nur noch das (einzige Stelle:
  // `QRCodeScreen`, `contactQrBody`). Die ALTE Gestalt — voller base64-Payload
  // unter demselben Stempel — kann nur noch von einem Gerät mit älterer App
  // kommen; sie fällt darum nach unten durch `classifyScan` und ist dort als
  // das benannt, was sie ist: Bestand, kein zweiter gleichberechtigter Sinn.
  // Ein Kontakt-Code lebt fünf Minuten, dieser Rest verschwindet also von
  // selbst — weggenommen wird er trotzdem nicht, solange alte Apps laufen.
  const arego = parseAregoCode(trimmed);
  const body = (arego?.type === "contact" ? arego.body : trimmed).trim();
  const { code, presence } = splitContactQrBody(body);
  // 2941i: Zum Server geht nur, was ein Kurzcode IST — der Code mit gültigem
  // Nachweis, oder genau sechs Zeichen (gestempelt, oder großgeschrieben wie
  // jeder QR einer älteren App). Vorher reichte ein beliebiger Text, dessen
  // Anfang vor dem ersten Punkt sechs Code-Zeichen hatte: ein QR mit
  // „Panama.de" oder ein kleingeschriebenes Wort ging als Einlöse-Versuch an
  // den Server — ein fremder Text in einem Server-Protokoll, und ein
  // „Code nicht gefunden" statt „Gescannter Inhalt".
  const codeShaped = presence !== null
    || (body.length === 6 && (arego?.type === "contact" || body === body.toUpperCase()));
  if (codeShaped && isShortCode(code)) {
    const res = await redeemShortCode(code, presence);
    // Ein Grund, den der Mensch lesen kann — statt „unbekannt" plus Roh-Text.
    if (!res.ok) return { type: "contact-failed", reason: res.reason };
    return { type: "contact", payload: res.payload, inPerson: res.inPerson };
  }
  // 3642v: the GiroCode is read in the core (card 9, cards module 0.134.5) —
  // without the module a transfer code would fall through as „unknown".
  await whenCards();
  return classifyScan(trimmed);
}

/**
 * Wie heißt das, was da gescannt wurde? Ein i18n-Schlüssel je Typ.
 *
 * Damit sagt JEDE Scan-Stelle dasselbe über denselben Code — auch die, für die
 * er nicht bestimmt war. Das ist der Kern von „er schweigt nie über einen Code,
 * den er erkennt": eine Stelle, die den Typ nicht bedienen kann, kann ihn
 * immer noch BENENNEN.
 */
export function scanKindLabelKey(type: ScanKind): string {
  switch (type) {
    case "device":        return "scan.kindDevice";
    case "contact":       return "scan.kindContact";
    case "child-link":    return "scan.kindChildLink";
    case "space-invite":  return "scan.kindSpaceInvite";
    case "theme":         return "scan.kindTheme";
    case "payment":       return "scan.kindPayment";
    case "recovery":      return "scan.kindRecovery";
    case "link":          return "scan.kindLink";
    case "otp":           return "scan.kindOtp";
    case "vault-device":  return "scan.kindVaultDevice";
    default:              return "scan.kindUnknown";
  }
}
