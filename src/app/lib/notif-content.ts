/**
 * Benachrichtigungs-Inhalt-Schalter (446e, erweitert 448aq, Default 459/459f) —
 * steuert, WAS in einer Benachrichtigung sichtbar wird: der Absender-/Anrufer-
 * Name und der Nachrichten-Inhalt.
 *
 * Default = ZUVERLÄSSIG ANONYM (459f, Aras-Entscheidung): Chat-Vorschau auf
 * „none". Der ANRUFER-NAME war dort ebenfalls an und ist es seit 1605q NICHT
 * mehr — Aras: „Als Standard soll es bewusst immer aus sein. Damit bewusst ein
 * Nutzer es einschaltet. Diese Entscheidung obliegt allein einem Nutzer ob er es
 * haben will oder nicht." Der Grund dafür kam von einer Stelle, die es 459f noch
 * nicht gab: seit 1605g gilt derselbe Schalter auch für den Anruf-Streifen
 * HINTER der Sperre, er entscheidet also nicht mehr nur über eine Meldung des
 * Betriebssystems, sondern über das, was ein Fremder mit dem gesperrten Gerät in
 * der Hand liest. 459f bleibt als Belegstelle stehen; für den Anruf-Namen gilt
 * seitdem 1605q. Die Nachrichten-Benachrichtigung zeigt generisch
 * „Neue Nachricht", kommt dafür aber ZUVERLÄSSIG — der Server schickt einen
 * notification-Display-Push, den das Android-System direkt anzeigt (ohne die App
 * zu wecken). Das löst Aras' „mal kommt's, mal nicht" (459f): der frühere
 * Default „full" hing am rein lokalen Nachfüllen, das Doze unzuverlässig machte.
 *
 * Wer Absender (Stufe „sender") oder Inhalt (Stufe „full") sehen will, stellt es
 * hoch — dann MUSS der Absender Name/Text im Push mitschicken, das läuft bewusst
 * über Google (Server formt die system-angezeigte Meldung danach). Das HOCHstellen
 * ist weiterhin mit Forensik-Hinweis bestätigt. Die Anzeige-Stufe wird bei jeder
 * Änderung an den Server gespiegelt (siehe collectPushPrefs / /push/register).
 *
 * 459h (Aras-Entscheidung): Dieses Hochstellen ist ein Opt-in NUR für
 * FSK-18-verifizierte Konten. Alle anderen Konten sehen die Chat-Vorschau-Auswahl
 * gar nicht (NotificationsTab blendet sie aus) und bleiben hart auf „none"
 * (zuverlässig anonym) — auch wenn lokal eine höhere Stufe gespeichert ist (z.B.
 * ein vom FSK-18-Stand zurückgestuftes Konto). Die wirksame Stufe liefert
 * `effectiveChatPreviewLevel()`; alle Pfade, die wirklich etwas verraten
 * (collectPushPrefs → Server, use-p2p-handlers → native Meldung), gehen darüber.
 *
 * Anruf-Name bleibt EIN Schalter (an/aus). Die Chat-Vorschau ist seit 448aq eine
 * 3-Stufen-Auswahl (wie Signal): nichts / nur Name / Name + Inhalt.
 *
 * War früher Idee 427; jetzt hier gebaut (427 bleibt geschlossen). Settings-UI
 * in `src/app/components/settings/NotificationsTab.tsx`.
 */

import { loadFsk } from "@/app/auth/fsk";
import { writeLocal, localKey } from "@/app/lib/local-store";

/** 448aq: Stufen der Chat-Vorschau in der Nachrichten-Benachrichtigung. */
export type ChatPreviewLevel = "none" | "sender" | "full";

/** Reihenfolge von „verrät am wenigsten" zu „verrät am meisten" (für Hoch-/Runter-Vergleiche). */
export const CHAT_PREVIEW_ORDER: ChatPreviewLevel[] = ["none", "sender", "full"];

export interface NotifContentSettings {
  /** Anruf: lokal aufgelösten Anrufer-Namen in der Anruf-Benachrichtigung zeigen. */
  caller_name: boolean;
  /** Chat: wie viel in der Nachrichten-Benachrichtigung erscheint (Default `full`, 459). */
  chat_preview: ChatPreviewLevel;
}

export const NOTIF_CONTENT_KEY = localKey("aregoland_notif_content", {
  stays: "unserved",
  why: "Wie viel eine Benachrichtigung zeigt, wählt der Mensch; es liegt nur auf dem Gerät, auf dem er es wählt.",
});

/**
 * Standard = ZUVERLÄSSIG ANONYM. Chat-Vorschau auf „none" → die Nachrichten-
 * Benachrichtigung zeigt generisch „Neue Nachricht", kommt aber dank des
 * system-angezeigten Push ZUVERLÄSSIG (kein „mal ja, mal nein"). Wer Absender
 * oder Inhalt sehen will, stellt die Vorschau hoch (Opt-in) — dann läuft das
 * bewusst über Google (Forensik-Hinweis beim Hochstellen). Aras-Entscheidung 459f:
 * „zuverlässig, zumindest anonym" als Standard.
 *
 * DER ANRUFER-NAME IST SEIT 1605q AUS. Er war 459f an, mit dem Argument, Anrufe
 * klingelten lang genug für einen zuverlässig erscheinenden Namen. Aras hat das
 * umgedreht (1605q): „Als Standard soll es bewusst immer aus sein." Anlass war
 * eine Stelle, die es 459f noch nicht gab — seit 1605g entscheidet derselbe
 * Schalter auch, ob der Name im Anruf-Streifen HINTER der Sperre steht. Damit
 * ist er nicht mehr nur eine Frage der Bequemlichkeit, sondern eine, die ein
 * Fremder mit dem gesperrten Gerät in der Hand beantwortet bekommt.
 *
 * WER HIER ETWAS ÄNDERT, ändert `loadNotifContentSettings` MIT. Diese Vorgabe
 * allein trägt nicht: sie greift nur, wenn es gar keinen Speicher gibt. Was der
 * unberührte Nutzer erbt, entscheidet die Lese-Zeile darunter — und genau dort
 * stand bis 1605q ein `!== false`, das jeden Unberührten auf AN setzte, egal was
 * hier steht. Beide Hälften gehören zusammen.
 */
export const NOTIF_CONTENT_DEFAULTS: NotifContentSettings = {
  caller_name: false,
  chat_preview: "none",
};

export function loadNotifContentSettings(): NotifContentSettings {
  if (typeof localStorage === "undefined") return { ...NOTIF_CONTENT_DEFAULTS };
  try {
    const raw = JSON.parse(localStorage.getItem(NOTIF_CONTENT_KEY) ?? "{}") as Record<string, unknown>;
    // 1605q: Default AUS — nur ein ausdrückliches `true` schaltet den
    // Anrufer-Namen ein. Bis dahin stand hier `!== false`, und das ist die
    // Hälfte, an der ein halber Umbau scheitert: was ein UNBERÜHRTER Nutzer
    // erbt, entscheidet DIESE Zeile, nicht die Konstante oben.
    //
    // DIE KONSTANTE IST TROTZDEM KEINE BUCHFÜHRUNG — sie trägt einen ANDEREN
    // Fall, und der ist im Browser erreichbar: ist der Speicher unlesbar,
    // fällt der Aufruf in den `catch` unten und gibt `NOTIF_CONTENT_DEFAULTS`
    // zurück. Gemessen (Befund des Prüfers, 1605t): mit kaputtem Speicher steht
    // hinter der Sperre kein Name; mit zurückgedrehter Konstante steht er da.
    // Wer hier aufräumt, weil die Konstante „nur bei fehlendem localStorage"
    // greift, nimmt also Verhalten weg. Zwei Hälften, zwei Wege — die Zeile
    // hier für den Normalfall, die Konstante für den kaputten Speicher.
    //
    // Wer die Einstellung je angefasst hat, hat den vollen Wert gespeichert
    // (`saveNotifContentSettings` schreibt das ganze Objekt), seine Wahl bleibt
    // also erhalten — auch ein ausdrückliches AN. Genau das meint Aras mit
    // „diese Entscheidung obliegt allein einem Nutzer": wer sich entschieden hat,
    // wird nicht überstimmt; wer nie etwas gesagt hat, bekommt das Stille.
    const caller_name = raw.caller_name === true;
    let chat_preview: ChatPreviewLevel;
    if (raw.chat_preview === "full" || raw.chat_preview === "sender" || raw.chat_preview === "none") {
      chat_preview = raw.chat_preview;
    } else if (raw.chat_content === true) {
      // Migration der alten Zwei-Schalter-Variante (446e) auf die 3 Stufen.
      chat_preview = "full";
    } else if (raw.chat_sender === true) {
      chat_preview = "sender";
    } else {
      // 459f: Unberührt → Standard „none" (zuverlässig anonym). Wer früher den
      // 459-Standard „full" geerbt, aber NIE selbst gespeichert hatte, erbt jetzt
      // den anonymen Standard; eine ausdrücklich gewählte Stufe bleibt erhalten.
      chat_preview = "none";
    }
    return { caller_name, chat_preview };
  } catch {
    return { ...NOTIF_CONTENT_DEFAULTS };
  }
}

export function saveNotifContentSettings(settings: NotifContentSettings): void {
  if (typeof localStorage === "undefined") return;
  writeLocal(NOTIF_CONTENT_KEY, JSON.stringify(settings));
  // 459f: Anzeige-Stufe ist Teil der server-seitigen Push-Formung → Token mit der
  // frischen Stufe neu registrieren (z.B. Opt-in auf „Absender"/„Inhalt").
  try {
    if (typeof window !== "undefined") window.dispatchEvent(new Event("aregoland-push-prefs-changed"));
  } catch {
    /* kein window */
  }
}

/** Anrufer-Namen in der Anruf-Benachrichtigung zeigen? */
export function showCallerName(): boolean {
  return loadNotifContentSettings().caller_name;
}

/**
 * 459h: Darf dieses Konto die Chat-Vorschau hochstellen (Absender/Inhalt
 * preisgeben, was über Google läuft)? Nur FSK-18-verifizierte Konten. Alle
 * anderen sehen die Auswahl gar nicht und bleiben auf „none".
 */
export function chatPreviewOptInAllowed(): boolean {
  try {
    return loadFsk()?.level === 18;
  } catch {
    // FSK nicht lesbar (kein DOM o.ä.) → privatsicher: nicht erlaubt.
    return false;
  }
}

/**
 * 459h: Die WIRKSAME Chat-Vorschau-Stufe nach FSK-18-Gate. Ist das Konto nicht
 * FSK-18-verifiziert, gilt hart „none" — egal was lokal gespeichert ist. Jeder
 * Pfad, der wirklich etwas verrät, muss diese Stufe verwenden (nicht den rohen
 * gespeicherten Wert), damit ein zurückgestuftes Konto nichts mehr preisgibt.
 */
export function effectiveChatPreviewLevel(): ChatPreviewLevel {
  const stored = loadNotifContentSettings().chat_preview;
  return chatPreviewOptInAllowed() ? stored : "none";
}

/** Gewählte (wirksame) Chat-Vorschau-Stufe. */
export function chatPreviewLevel(): ChatPreviewLevel {
  return effectiveChatPreviewLevel();
}

/** Absender-Namen in der Nachrichten-Benachrichtigung zeigen? (Stufe ≥ „nur Name") */
export function showChatSender(): boolean {
  return effectiveChatPreviewLevel() !== "none";
}

/** Nachrichten-Inhalt (Vorschau) in der Benachrichtigung zeigen? (Stufe „Name + Inhalt") */
export function showChatContent(): boolean {
  return effectiveChatPreviewLevel() === "full";
}
