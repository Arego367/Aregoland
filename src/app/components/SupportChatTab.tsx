import { useState, useRef, useCallback, useEffect, useMemo } from "react";
import { useTranslation } from "@/i18n/react";
import { MessageCircle, Info, X, Paperclip, Send } from "lucide-react";
import i18n from "@/i18n/i18n";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "./AppHeader";
import Button from "./Button";
import Toggle from "./Toggle";
import { loadAlId, type UserIdentity } from "@/app/auth/identity";
import { useDraft } from "@/app/hooks/use-draft";
import {
  buildSupportDiagnostics,
  commitSupportDiagnosticsSent,
  buildSettingsBlock,
  buildTechInfoBlock,
  getSettingsInfo,
  getTechInfo,
  SETTINGS_GROUPS,
  diagnosticsEnabledSummary,
  type ProbeId,
} from "@/app/lib/diagnostics";
import {
  type SupportMsg,
  type SupportTicket,
  getSupportTicket,
  upsertSupportTicket,
  markSupportTicketRead,
  notifySupportUnreadChanged,
  noteSupportTicketChecked,
  noteSupportTicketMiss,
  stripSupportFinalMarker,
  supportTicketDetached,
  SUPPORT_DRAFT_KEY,
} from "@/app/lib/supportTickets";
import TextField from "./TextField";
import CollapsibleSection from "./CollapsibleSection";
import ReadoutField from "./ReadoutField";
import NoticeBox from "./NoticeBox";
import LiveRegion from "./LiveRegion";
import { writeLocal, localKey } from "@/app/lib/local-store";

/**
 * 570a — Support-Chat. Aus dem Aregoland-Official-Raum (6.10, SpacesScreen) in die
 * Hilfe herausgelöst: der Support lebt jetzt nur noch unter Hilfe → Support-Chat,
 * der Official-Raum bleibt reines öffentliches Schaufenster (ohne Support). Funktion
 * unverändert: Senden, Team-Antworten, Technik-Schalter (565f), Screenshots.
 *
 * Server-Pfad: jede Meldung legt ein Issue im PRIVATEN Repo Aregoland/aregoland-support
 * (Forgejo, nur das Team sieht es) an — bewusster, gedeckelter Server-Kanal. Privat, aber
 * NICHT anonym: die AL-ID steht als Marker <!-- al-id:... --> im Fußtext des Issues
 * (server.js buildSupportFooter), damit das Team das Anliegen dem richtigen Konto zuordnen
 * kann. Fürs Abrufen der Antworten merkt sich das Gerät zusätzlich LOKAL Ticket-Nummer +
 * Geheimnis/Token (566b) und ruft damit über den schmalen Check /support/replies NUR die
 * Antworten genau dieses einen Tickets ab.
 */

const SUPPORT_HINT_DISMISSED_KEY = localKey("aregoland_support_hint_dismissed", {
  stays: "marker",
  why: "Einmal-Merker: der Support-Hinweis wurde auf diesem Gerät weggeklickt.",
});
// 619: Wahl des „Technische Infos beilegen"-Schalters merken. Einmal an, bleibt an,
// bis der Nutzer ihn selbst wieder ausschaltet (Aras: „einmal eingeschaltet, weiß ich
// das für immer"). Default weiter AUS (kein Schlüssel = aus).
const SUPPORT_ATTACH_TECHINFO_KEY = localKey("aregoland_support_attach_techinfo", {
  stays: "device",
  why: "Ob einer Support-Nachricht die Technik-Angaben DIESES Geräts beiliegen, gilt für dieses Gerät.",
});
// 637c: EIN dauerhafter Schalter „Diagnose mitsenden" — er entscheidet nur, OB die
// (in der Diagnose-Einstellung eingeschalteten) Aufzeichnungen beim Senden beigelegt
// werden. Die AUSWAHL, welche Kategorien aufgezeichnet werden, lebt ausschließlich in
// Hilfe → Diagnose (Aras, #29: „was wird protokolliert" vs. „mitsenden ja/nein"
// getrennt). Default AUS (kein Schlüssel = aus).
const SUPPORT_ATTACH_DIAG_KEY = localKey("aregoland_support_attach_diag", {
  stays: "device",
  why: "Ob einer Support-Nachricht die Diagnose DIESES Geräts beiliegt, gilt für dieses Gerät.",
});
// 959: Dritter dauerhafter Schalter „Meine Einstellungen beilegen". Legt die
// Schalter-Stellungen des Nutzers bei (getSettingsInfo/buildSettingsBlock in
// diagnostics.ts) — die haeufigste unsichtbare Ursache eines Anliegens: „meine
// Nachrichten-Meldungen sind aus und ich weiss es nicht". Wie die beiden anderen:
// einmal an, bleibt an; Default AUS (kein Schluessel = aus).
const SUPPORT_ATTACH_SETTINGS_KEY = localKey("aregoland_support_attach_settings", {
  stays: "device",
  why: "Ob einer Support-Nachricht der Schalter-Stand DIESES Geräts beiliegt, gilt für dieses Gerät.",
});
// 651c: Grenzen auf volle 1 GB pro Anhang, bis 20 Anhaenge, Fotos UND Videos. Der
// Support-Kanal geht bewusst ueber den Server (als Forgejo-Meldung), ist KEIN P2P-Fall
// der eisernen Server-Regel. Anhaenge werden EINZELN gestreamt (nicht mehr als base64 in
// EINEM Body): pro Datei ein direkter Upload ueber /support/attachment, den der Server
// live zu Forgejo durchreicht (nichts komplett im RAM, 'Server bleibt klein'). Muss mit
// signaling-server/server.js (SUPPORT_MAX_ATTACHMENT_BYTES / MAX_FILES), Forgejo (app.ini
// [attachment] MAX_SIZE=1024/MAX_FILES=20) und nginx (client_max_body_size auf
// /support/attachment) zusammenpassen.
//
// VIERTE Stelle, die mitwandern muss: die Zahl steht auch AUSGESCHRIEBEN im Text, den der
// Nutzer liest — 'spaces.officialSupportAttachTitle', '…ErrTooLargeOne', '…ErrTooLargeMany'
// (alle Locales). Genau das lief in Support #101 auseinander: nginx wies bei 1 MiB ab (die
// Location fehlte, also griff der Standard), die Konstanten hier sagten 1 GiB, und der Text
// behauptete '150 MB' — eine Zahl, die zu keiner der drei passte. Wer diese Grenze aendert,
// aendert den Text in allen Locales mit.
const SUPPORT_MAX_FILES = 20;
const SUPPORT_MAX_FILE_BYTES = 1024 * 1024 * 1024;
// Dieselbe Grenze als Aufschrift fuer die Texte, aus der Konstante abgeleitet statt
// noch einmal getippt. Zwei Gruende:
//   1. Genau das lief in Support #101 auseinander (siehe oben) — eine Zahl, die in
//      der Sprachdatei steht, wandert beim naechsten Aendern der Grenze nicht mit.
//   2. In einer ZAHLFORM (`…_one` / `…_other`) darf ueberhaupt keine feste Ziffer
//      stehen: der Pruefer kann eine feste GROESSE nicht von einer festen ANZAHL
//      unterscheiden, und in sechs Sprachen gilt die Einzahl-Form auch fuer 21, 31,
//      41 … (tests/plural-hardcoded-number.smoke.mjs). Der Text nennt die Groesse
//      darum als `{{limit}}`.
// Die aelteren Geschwister-Texte (`…ErrTooLargeOne`/`…Many`) tragen die Zahl noch
// ausgeschrieben — sie sind keine Zahlformen und bleiben unberuehrt.
const SUPPORT_MAX_FILE_LABEL = `${SUPPORT_MAX_FILE_BYTES / (1024 * 1024 * 1024)} GB`;

// 657b: Zeitstempel pro Nachricht — wie in einem normalen Messenger. Uhrzeit immer,
// zusätzlich das Datum, sobald die Nachricht nicht mehr von heute ist. `ts` ist ein
// ISO-Zeitpunkt (wann geschrieben). Locale folgt der App-Sprache. Rückgabe: kurzer
// Anzeige-Text (Blase) + langer Vorlese-Text (title/aria).
const formatSupportTimestamp = (iso: string): { short: string; full: string } => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return { short: "", full: "" };
  const locale = i18n.language || "de";
  const time = d.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  // Jahr nur zeigen, wenn es nicht das laufende Jahr ist (kompakt wie im Messenger).
  const dateOpts: Intl.DateTimeFormatOptions =
    d.getFullYear() === now.getFullYear()
      ? { day: "numeric", month: "short" }
      : { day: "numeric", month: "short", year: "numeric" };
  const date = d.toLocaleDateString(locale, dateOpts);
  const full = d.toLocaleString(locale, {
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
  return { short: sameDay ? time : `${date}, ${time}`, full };
};

const detectSupportPlatform = (): string => {
  const ua = typeof navigator !== "undefined" ? (navigator.userAgent || "") : "";
  if (/Android/i.test(ua)) return "Mobile/Android";
  if (/iPhone|iPad|iPod/i.test(ua)) return "Mobile/iOS";
  if (/Mobile/i.test(ua)) return "Mobile";
  if (/Macintosh|Mac OS X/i.test(ua)) return "Desktop/macOS";
  if (/Windows/i.test(ua)) return "Desktop/Windows";
  if (/Linux/i.test(ua)) return "Desktop/Linux";
  return "Desktop";
};

// 651a: Video-Anhang erkennen — primaer am MIME-Typ, ersatzweise an der Endung
// (Android content://-Picker liefert teils File.type === ""). Nur fuer die Vorschau-
// Kachel und die mitgesendete contentType; der Server prueft ohnehin erneut.
const VIDEO_EXT_RE = /\.(mp4|mov|m4v|webm|mkv|avi|3gp|3gpp|ogv|ogg|mpg|mpeg|ts)$/i;
const isVideoFile = (file: File): boolean =>
  (file.type || "").startsWith("video/") || VIDEO_EXT_RE.test(file.name || "");

// ── Anhänge: spätes Lesen war die Ursache ────────────────────────────────────
// Anhänge gehen als ROHER Datei-Körper an /support/attachment (651c: Stream statt
// base64, ein Video darf 1 GB groß sein und passt nicht in den Speicher). Genau
// daran zerbrach der Screenshot auf einem Gerät, während derselbe Weg auf einem
// zweiten zur selben Zeit durchlief: `fetch(…, { body: file })` liest die Datei
// NICHT beim Aufruf, sondern erst während der Übertragung. Der Browser prüft dabei
// den Schnappschuss nach, den die Auswahl festgehalten hat (Größe, Änderungszeit,
// Leserecht auf die content://-Adresse). Passt er nicht mehr — die Galerie hat das
// Bild nach dem Auswählen noch einmal geschrieben, das Leserecht ist mit dem
// Wechsel in den Hintergrund erloschen —, wirft er `NotReadableError`.
//
// JEDE andere Datei-Stelle der App liest die Bytes im Moment des Zugriffs
// (`file.arrayBuffer()` in Wolke, Chat, Haus-Wolke); der Support-Anhang war die
// einzige mit spätem Lesen und die einzige, die diesen Fehler kennt. Zwei Riegel
// dagegen, beide hier:
//   1. beim AUSWÄHLEN sofort lesen (kleine Dateien) — dann gibt es zwischen Wahl
//      und Senden nichts mehr, was verfallen könnte;
//   2. beim SENDEN einen Nachlese-Versuch aus dem Speicher, falls Riegel 1 nicht
//      gegriffen hat.
// Große Dateien (Videos) bleiben beim Streamen — dort ist der Speicher die
// größere Gefahr.
const SUPPORT_PREREAD_MAX_FILE_BYTES = 32 * 1024 * 1024;
// Deckel über ALLE vorgelesenen Anhänge eines Feldes zusammen: 20 × 32 MiB wären
// sonst 640 MiB im Speicher eines Telefons.
const SUPPORT_PREREAD_BUDGET_BYTES = 96 * 1024 * 1024;

/** Wirft der Browser, weil er die AUSGEWÄHLTE DATEI nicht (mehr) lesen kann? */
const isUnreadableFileError = (e: unknown): boolean => {
  const err = e as { name?: unknown; message?: unknown } | null;
  if (typeof err?.name === "string" && err.name === "NotReadableError") return true;
  // Ältere WebViews werfen einen nackten Error ohne `name`; der Wortlaut ist dann
  // das einzige Merkmal ("The requested file could not be read").
  return /not\s*readable|could not be read/i.test(String(err?.message ?? ""));
};

/** Bytes JETZT lesen und als reine Speicher-Datei zurückgeben (gleicher Name/MIME). */
const readFileIntoMemory = async (f: File): Promise<File> => {
  const buf = await f.arrayBuffer();
  // `type` bewusst durchreichen, auch wenn es leer ist: der Android-content://-Fall
  // (File.type === "") wird erst im Sende-Weg ersetzt (651a), nicht hier.
  return new File([buf], f.name, { type: f.type, lastModified: f.lastModified });
};

/** Wie EIN Anhang ausging — der Grund zählt, nicht nur „ging nicht" (P14). */
type SupportUploadResult =
  | { kind: "ok"; markdown: string | null }
  /** Die Datei ließ sich auf DIESEM Gerät nicht lesen. Nur ein neues Auswählen hilft. */
  | { kind: "unreadable" }
  | { kind: "too_large" }
  /** Server/Leitung beim Hochladen — nicht das Gerät. */
  | { kind: "failed" };

/**
 * EINEN Anhang hochladen. Wirft nie — jeder Ausgang kommt als Ergebnis zurück,
 * damit ein einzelner Anhang nicht den ganzen Sende-Weg aus der Bahn wirft (genau
 * das machte aus einem unlesbaren Screenshot die Meldung „Server nicht erreichbar",
 * obwohl die Nachricht längst am Server stand).
 */
const uploadSupportAttachment = async (args: {
  file: File;
  contentType: string;
  issueNumber: number;
  token: string;
}): Promise<SupportUploadResult> => {
  const url = `/support/attachment?issue_number=${args.issueNumber}&token=${encodeURIComponent(args.token)}`;
  const send = (body: File) =>
    fetch(url, {
      method: "POST",
      headers: { "Content-Type": args.contentType, "x-filename": encodeURIComponent(args.file.name) },
      body,
    });

  let res: Response;
  try {
    res = await send(args.file);
  } catch (e) {
    if (!isUnreadableFileError(e)) return { kind: "failed" };
    // Riegel 2: die Bytes jetzt selbst holen und den Körper daraus schicken. Große
    // Dateien NICHT — dort wäre der Speicher der größere Schaden.
    if (args.file.size > SUPPORT_PREREAD_MAX_FILE_BYTES) return { kind: "unreadable" };
    try {
      res = await send(await readFileIntoMemory(args.file));
    } catch {
      return { kind: "unreadable" };
    }
  }
  if (!res.ok) return res.status === 413 ? { kind: "too_large" } : { kind: "failed" };
  try {
    const data = await res.json();
    return { kind: "ok", markdown: typeof data?.markdown === "string" ? data.markdown : null };
  } catch {
    // Hochgeladen ist hochgeladen — nur die Markdown-Zeile fehlt. Der Anhang hängt
    // am Anliegen (Forgejo-Anlage), er ist im Text bloß nicht verlinkt.
    return { kind: "ok", markdown: null };
  }
};

// 566b: Support-Chat als echtes Hin-und-Her. Das Gerät merkt sich LOKAL, welches
// Ticket „seins" ist (Ticket-Nummer + Geheimnis/Token) und den Gesprächsverlauf.
// 570b: Der Verlauf liegt jetzt in der gemeinsamen Anliegen-Liste (supportTickets.ts);
// dieser Chat arbeitet immer auf genau EINEM aktiven Anliegen daraus.

export default function SupportChatTab({
  onBack,
  identity,
  initialIssueNumber,
  onOpenProfile,
  onOpenQRCode,
  onOpenSettings,
  onOpenHelp,
  onOpenTickets,
}: {
  onBack: () => void;
  identity: UserIdentity | null;
  /** 570b: Aus der Anliegen-Übersicht angetipptes Anliegen (2.3.1.1) — der EINE Weg,
   *  einen bestehenden Faden fortzuführen. Ohne Angabe (Hilfe-Menü, Deep-Links)
   *  beginnt der Chat ein neues Anliegen (1189). */
  initialIssueNumber?: number | null;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  /**
   * Weg in die Anliegen-Übersicht (2.3.1.1). Optional, weil der Chat auch
   * eigenständig gerendert wird (Prüfläufe); ohne ihn fällt der Knopf weg statt
   * ins Leere zu führen.
   */
  onOpenTickets?: () => void;
}) {
  const { t } = useTranslation();

  // Support #91: Das Support-Anliegen ist der längste Fließtext der App und
  // wurde bisher bei jedem Reiter-Wechsel verworfen. Bleibt jetzt stehen, bis
  // es abgeschickt ist.
  const [supportInput, setSupportInput, clearSupportDraft] = useDraft(SUPPORT_DRAFT_KEY);
  // 565f/619: Schalter „Technische Infos beilegen". Seine Wahl bleibt erhalten — einmal
  // an, bleibt an, bis der Nutzer ihn wieder ausschaltet (619; Default AUS).
  const [supportAttachTechInfo, setSupportAttachTechInfoState] = useState<boolean>(
    () => localStorage.getItem(SUPPORT_ATTACH_TECHINFO_KEY) === "1",
  );
  const setSupportAttachTechInfo = useCallback((on: boolean) => {
    writeLocal(SUPPORT_ATTACH_TECHINFO_KEY, on ? "1" : "0");
    setSupportAttachTechInfoState(on);
  }, []);
  // 637c: „Diagnose mitsenden"-Schalter — seine Wahl bleibt erhalten (einmal an,
  // bleibt an; Default AUS). Er schaltet NUR das Beilegen, nicht die Aufzeichnung.
  const [supportAttachDiag, setSupportAttachDiagState] = useState<boolean>(
    () => localStorage.getItem(SUPPORT_ATTACH_DIAG_KEY) === "1",
  );
  const setSupportAttachDiag = useCallback((on: boolean) => {
    writeLocal(SUPPORT_ATTACH_DIAG_KEY, on ? "1" : "0");
    setSupportAttachDiagState(on);
  }, []);
  // 959: „Meine Einstellungen beilegen" — dritter dauerhafter Schalter (Default AUS).
  // Legt einen Schnappschuss der eigenen Schalter-Stellungen bei; was drinsteht,
  // liest der Nutzer darunter im Klartext, bevor er sendet.
  const [supportAttachSettings, setSupportAttachSettingsState] = useState<boolean>(
    () => localStorage.getItem(SUPPORT_ATTACH_SETTINGS_KEY) === "1",
  );
  const setSupportAttachSettings = useCallback((on: boolean) => {
    writeLocal(SUPPORT_ATTACH_SETTINGS_KEY, on ? "1" : "0");
    setSupportAttachSettingsState(on);
  }, []);
  // 619: Beilegen-Bereich ein-/ausgeklappt; `diagTick` erzwingt das Neu-Bauen der
  // Vorschau nach dem Senden (die Wasserzeichen sind dann vorgerückt).
  const [attachOpen, setAttachOpen] = useState(false);
  const [diagTick, setDiagTick] = useState(0);
  const bumpDiag = useCallback(() => setDiagTick((n) => n + 1), []);
  const [supportSending, setSupportSending] = useState(false);
  const [supportPendingFiles, setSupportPendingFiles] = useState<File[]>([]);
  const [supportHintDismissed, setSupportHintDismissed] = useState<boolean>(
    () => localStorage.getItem(SUPPORT_HINT_DISMISSED_KEY) === "1",
  );
  const [supportResult, setSupportResult] = useState<
    | { kind: "error"; text: string }
    // 1595: „angekommen, aber nicht ganz" — die Nachricht steht am Anliegen, ein
    // Anhang blieb zurück. Weder rot (es ging etwas raus) noch grün (es fehlt
    // etwas): ein eigener Ton, sonst wäre eine der beiden Aussagen unwahr (P16).
    | { kind: "warn"; text: string }
    | { kind: "success"; text: string }
    | null
  >(null);
  const supportFileInputRef = useRef<HTMLInputElement>(null);
  // 1595: Was vom Vorlese-Deckel dieses Chats noch übrig ist (siehe
  // SUPPORT_PREREAD_BUDGET_BYTES). Als Ref, nicht als State: es steuert nichts an
  // der Anzeige, ein Neuzeichnen deswegen wäre reine Arbeit.
  const preReadBudgetRef = useRef(SUPPORT_PREREAD_BUDGET_BYTES);

  // 1189: Ohne `initialIssueNumber` beginnt der Chat mit einem LEEREN Faden. Vorher
  // wurde hier das jüngste Anliegen fortgeführt (`latestSupportTicket()`); Aras in
  // Support #112: „sehr selten brauche ich den gleichen, wenn ich brauche kann ich
  // auch unter alle anliegen gehen und drauf zugreifen."
  //
  // NICHT OFFENSICHTLICH — was „neu" hier NICHT heißt: Auf dem Server entsteht
  // nichts. Ein Issue legt erst `handleSendSupport` an, ein geöffneter und wieder
  // verlassener Chat hinterlässt also kein leeres Anliegen. Und der bisherige Faden
  // ist nicht weg: er steht vollständig unter Hilfe → Meine Anliegen (2.3.1.1) und
  // wird beim Antippen von dort mit `initialIssueNumber` fortgeführt — das ist ab
  // jetzt der einzige Weg dorthin.
  const [supportTicket, setSupportTicket] = useState<SupportTicket | null>(() =>
    initialIssueNumber ? getSupportTicket(initialIssueNumber) : null,
  );
  // 570b: ein Anliegen anlegen/aktualisieren — schreibt in die gemeinsame Liste
  // (supportTickets.ts) und setzt es als aktives Anliegen dieses Chats.
  const persistSupportTicket = useCallback((ticket: SupportTicket) => {
    upsertSupportTicket(ticket);
    setSupportTicket(ticket);
  }, []);
  // 570b: „Neues Anliegen" beendet nur die aktive Ansicht — das bisherige Anliegen
  // bleibt in der Liste (Hilfe → Meine Anliegen), nichts wird gelöscht.
  const startNewTicket = useCallback(() => {
    setSupportTicket(null);
    setSupportResult(null);
  }, []);

  // Hat der Chat einen Faden mit Verlauf vor sich? Trennt die beiden Ansichten:
  // frische Meldung (leer) vs. laufendes Anliegen (Kopfzeile, Sprechblasen).
  const hatVerlauf = !!supportTicket && supportTicket.messages.length > 0;

  // 990: Ist das gezeigte Anliegen endgültig abgeschlossen? Dann ist es
  // schreibgeschützt — Eingabe weg, Hinweis statt dessen. Das Urteil kommt vom
  // Server (`final` aus /support/replies, siehe supportTickets.ts); die App legt
  // es nicht selbst fest und leitet es auch NICHT aus `state === "closed"` ab.
  // Ohne Anliegen (frische Meldung) nie gesperrt.
  const supportFinalClosed = supportTicket?.finalClosed === true;
  // 1018l: Der Antwort-Schlüssel ist weg (Frist abgelaufen) — neue Team-Antworten
  // lassen sich nicht mehr abholen. Beim endgültig abgeschlossenen Anliegen NICHT
  // zeigen: dort kommt ohnehin nichts mehr und die Eingabe ist weg, der Hinweis
  // liefe ins Leere und stünde neben der Abschluss-Box.
  const supportDetached =
    !!supportTicket && !supportFinalClosed && supportTicketDetached(supportTicket);

  // 625j: Anliegen geöffnet = gelesen. Sobald der Chat ein Anliegen mit bereits
  // vorliegenden Team-Antworten zeigt, `lastTeamId` hochsetzen — das räumt den
  // ungelesen-Punkt (Anliegen-Übersicht + Profil-Avatar) weg. Neue Antworten, die
  // WÄHREND des Ansehens reinkommen, markiert der Poll unten gleich mit als gelesen.
  useEffect(() => {
    if (!supportTicket || supportTicket.issueNumber <= 0) return;
    const updated = markSupportTicketRead(supportTicket.issueNumber);
    if (updated) setSupportTicket(updated);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supportTicket?.issueNumber]);

  const dismissSupportHint = () => {
    writeLocal(SUPPORT_HINT_DISMISSED_KEY, "1");
    setSupportHintDismissed(true);
  };

  const handlePickSupportFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files ?? []);
    e.target.value = ""; // zuerst zuruecksetzen: erlaubt erneute Auswahl derselben Datei
    if (!picked.length) return;
    // accept="image/*,video/*" filtert bereits im Picker (Fotos + Videos, 651a). Den
    // MIME-Typ NICHT erneut hart pruefen: der Android-System-Picker liefert content://-
    // URIs, deren MIME der WebView teils nicht aufloest (File.type === ""). Ein
    // startsWith('image/') verwirft solche Medien still — der Anhang landet nie im Feld.
    // Sende-Pfad und Server defaulten ohnehin auf image/png, also hier nur nach Groesse
    // filtern.
    const valid = picked.filter((f) => f.size <= SUPPORT_MAX_FILE_BYTES);
    const tooLargeCount = picked.length - valid.length;
    // 1595, Riegel 1: die Bytes SOFORT lesen, solange die Auswahl frisch ist. Danach
    // hängt der Anhang an nichts mehr, was verfallen kann — der Fall aus 1595 (die
    // Datei war beim Senden nicht mehr lesbar, die App meldete „Server nicht
    // erreichbar") entsteht dann gar nicht erst.
    //
    // Best-Effort, ausdrücklich KEINE Hürde: geht das Lesen jetzt schon nicht, wird die
    // Datei trotzdem übernommen und der Sende-Weg meldet es später mit Grund. Ein
    // stilles Verwerfen im Auswahl-Handler ist der Fehler aus Aufgabe 34 (der Anhang
    // verschwand ohne ein Wort) — der darf hier nicht zurückkommen.
    const held: File[] = [];
    for (const f of valid) {
      if (f.size <= SUPPORT_PREREAD_MAX_FILE_BYTES && f.size <= preReadBudgetRef.current) {
        try {
          const inMemory = await readFileIntoMemory(f);
          preReadBudgetRef.current -= f.size;
          held.push(inMemory);
          continue;
        } catch {
          /* Nicht lesbar → unverändert übernehmen, der Sende-Weg sagt Bescheid. */
        }
      }
      held.push(f);
    }
    setSupportPendingFiles((prev) => [...prev, ...held].slice(0, SUPPORT_MAX_FILES));
    if (tooLargeCount > 0) {
      setSupportResult({
        kind: "error",
        text:
          tooLargeCount === 1
            ? t("spaces.officialSupportErrTooLargeOne")
            : t("spaces.officialSupportErrTooLargeMany", { count: tooLargeCount }),
      });
    }
  };

  const removeSupportPendingFile = (idx: number) => {
    setSupportPendingFiles((prev) => prev.filter((_, i) => i !== idx));
  };

  const probeTitle = useCallback((id: ProbeId) => t(`settings.diagnostics.${id}.title`), [t]);

  // 637c: Sammel-Stand der in Hilfe → Diagnose eingeschalteten Kategorien (nur lesend,
  // hier nicht schaltbar). Zeigt unter dem Mitsenden-Schalter, wie viele Aufzeichnungen
  // beim Senden mitgehen würden. Bei jedem Öffnen/Schalter-Wechsel frisch gelesen.
  const diagSummary = useMemo(() => {
    void diagTick;
    void attachOpen;
    return diagnosticsEnabledSummary();
  }, [diagTick, attachOpen]);

  // 619: Was beim Senden mitgeht — automatisch, kein eigener Knopf mehr. Technik-Block
  // (wenn der Schalter an ist) plus — nur wenn „Diagnose mitsenden" an ist — die in der
  // Diagnose-Einstellung eingeschalteten Aufzeichnungen, aber NUR das Neue seit dem
  // letzten Senden (Wasserzeichen). Der Nutzer sieht den fertigen Text in der Vorschau,
  // bevor er sendet (kein heimliches Mitsenden). Neu berechnet bei jeder Schalter-
  // Änderung und nach dem Senden (diagTick).
  // 959: Werte-Liste der Einstellungen — bei jedem Oeffnen und nach dem Senden
  // frisch, aber nicht bei jedem Tastendruck im Nachrichtenfeld neu gelesen
  // (der Sammler fasst ~20 Speicher-Schluessel an). Gleicher Takt wie diagSummary.
  const settingsRows = useMemo(() => {
    void diagTick;
    void attachOpen;
    return getSettingsInfo();
  }, [diagTick, attachOpen]);

  const attachmentPreview = useMemo(() => {
    void diagTick; // Abhängigkeit: Neu-Bauen nach dem Senden
    const parts: string[] = [];
    if (supportAttachDiag) {
      const diag = buildSupportDiagnostics(probeTitle);
      if (diag.text) parts.push(diag.text);
    }
    if (supportAttachTechInfo) parts.push(buildTechInfoBlock());
    if (supportAttachSettings) parts.push(buildSettingsBlock());
    return parts.join("\n\n");
  }, [supportAttachTechInfo, supportAttachDiag, supportAttachSettings, probeTitle, diagTick]);

  // Anzahl beigelegter Quellen für die Kurz-Zusammenfassung in der Kopfzeile
  // (Technische Infos + Diagnose-Mitsenden als je EINE Quelle).
  const attachCount = useMemo(() => {
    let n = supportAttachTechInfo ? 1 : 0;
    if (supportAttachDiag) n += 1;
    if (supportAttachSettings) n += 1;
    return n;
  }, [supportAttachTechInfo, supportAttachDiag, supportAttachSettings]);

  const handleSendSupport = async () => {
    const trimmed = supportInput.trim();
    if ((!trimmed && supportPendingFiles.length === 0) || !identity || supportSending) return;
    setSupportSending(true);
    setSupportResult(null);
    const filesSnapshot = supportPendingFiles;
    // 619: Technische Infos und Diagnose werden beim Senden automatisch beigelegt
    // (kein eigener Knopf mehr) — der Nutzer hat sie über die dauerhaften Schalter
    // im Beilegen-Bereich vorgewählt und in der Vorschau gesehen. Diagnose enthält NUR
    // Neues seit dem letzten Senden (Wasserzeichen), Technik ist ein Schnappschuss.
    const techBlock = supportAttachTechInfo ? buildTechInfoBlock() : null;
    // 959: Einstellungs-Block nur, wenn der Nutzer den Schalter selbst gesetzt hat.
    const settingsBlock = supportAttachSettings ? buildSettingsBlock() : null;
    const diag = supportAttachDiag ? buildSupportDiagnostics(probeTitle) : { text: null, watermarks: [] };
    let text = trimmed || "(nur Screenshot)";
    if (diag.text) text = `${text}\n\n${diag.text}`;
    if (techBlock) text = `${text}\n\n${techBlock}`;
    if (settingsBlock) text = `${text}\n\n${settingsBlock}`;
    const sentDiagnostics = !!diag.text;
    // Eingabe NICHT vorab leeren: bei Fehler (429, Netz, Upload) bleibt der getippte
    // Text erhalten. Geleert wird erst nach bestätigtem Versand (onSent).

    const locale = i18n.language || "de";
    const platform = detectSupportPlatform();
    const isMobile = platform.startsWith("Mobile");
    const labels = ["triage", "support", isMobile ? "mobile" : "desktop"];
    // 625: öffentliche AL-ID des Kontos automatisch mit (kein Tippfeld) — die KZ weist
    // ein Anliegen der bekannten AL-ID dem CEO zu. Fehlt sie, geht es ohne AL-ID raus.
    const alId = loadAlId();
    // 618: Ein bestehendes Anliegen ist IMMER „dasselbe" — auch ein abgeschlossenes.
    const activeTicket = supportTicket && supportTicket.issueNumber > 0 ? supportTicket : null;

    // Gemeinsamer Erfolgs-Abschluss: lokales Ticket fortschreiben, Eingabe/Anhänge
    // leeren, Diagnose-Wasserzeichen setzen. `replyToken` überschreibt das lokale Token
    // nur, wenn der Server (neu/Alt-Ticket) eines vergeben hat.
    // 1595: `attachedCount` ist die Zahl der Anhänge, die WIRKLICH am Anliegen
    // liegen — nicht die Zahl der ausgewählten. Ohne den Unterschied stünde in der
    // eigenen Sprechblase „📎 2 Anhänge", während beim Team keiner ankam (P16).
    const onSent = (issueNumber: number, replyToken: string | null, attachedCount = filesSnapshot.length) => {
      // `clearSupportDraft` statt `setSupportInput("")`: `onSent` läuft nach dem
      // Netz-Weg (samt Bild-Upload). Hat der Nutzer inzwischen den Reiter
      // gewechselt, ist diese Komponente ausgehängt und ein State-Setzer liefe
      // ins Leere — das abgeschickte Anliegen bliebe dauerhaft als Entwurf
      // stehen. Der direkte Weg in den Speicher wirkt auch dann.
      clearSupportDraft();
      setSupportPendingFiles([]);
      const shotNote = attachedCount
        ? `${trimmed ? "\n" : ""}📎 ${t("spaces.officialSupportScreenshotCount", { count: attachedCount })}`
        : "";
      const attachNote =
        diag.text || techBlock || settingsBlock
          ? `${trimmed || attachedCount ? "\n" : ""}🔧 ${t("spaces.officialSupportAttachedNote")}`
          : "";
      const meMsg: SupportMsg = {
        id: `me-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        from: "me",
        text: `${trimmed}${shotNote}${attachNote}`.trim() || "📎",
        ts: new Date().toISOString(),
      };
      if (activeTicket) {
        persistSupportTicket({
          ...activeTicket,
          token: replyToken || activeTicket.token,
          state: "open",
          messages: [...activeTicket.messages, meMsg],
          updatedAt: meMsg.ts,
          // 1018l: Der Fehlgriff-Zähler gehört zurück auf null. Schreiben belegt,
          // dass der Faden wieder steht — der Server hat die Nachricht ja
          // angenommen und dabei ggf. einen frischen Schlüssel vergeben. Ohne
          // dieses Zurücksetzen bliebe der „Faden gerissen"-Hinweis stehen
          // (`...activeTicket` schleppt `misses` sonst mit) und das Anliegen
          // würde weiter nur einmal am Tag abgefragt, obwohl gerade eine Antwort
          // unterwegs sein kann.
          misses: 0,
        });
      } else {
        persistSupportTicket({
          issueNumber,
          token: replyToken || "",
          state: "open",
          messages: [meMsg],
          lastTeamId: 0,
          updatedAt: meMsg.ts,
        });
      }
      if (sentDiagnostics) {
        commitSupportDiagnosticsSent(diag.watermarks);
        bumpDiag();
        setSupportResult({ kind: "success", text: t("spaces.officialSupportDiagSent") });
      }
    };

    // 990: Der Server hat abgelehnt, weil das Anliegen endgültig abgeschlossen ist (409).
    // Trifft den Fall, den die Oberfläche allein nicht abdecken kann: ein Tab, der schon
    // offen stand, als das Anliegen verabschiedet wurde. Deshalb hier nicht nur meckern,
    // sondern die Sperre lokal nachziehen — dann verschwindet die Eingabe sofort und der
    // Hinweis mit dem Weg zum neuen Anliegen steht da. Der getippte Text bleibt stehen
    // (wie bei jedem anderen Sende-Fehler), er lässt sich ins neue Anliegen kopieren.
    const onFinalClosedRejected = () => {
      setSupportResult({ kind: "error", text: t("spaces.officialSupportErrClosedFinal") });
      if (activeTicket) persistSupportTicket({ ...activeTicket, state: "closed", finalClosed: true });
    };

    try {
      // Ohne Anhang → schlanker Ein-Schritt-Weg (nur Text) über /support.
      if (filesSnapshot.length === 0) {
        const res = await fetch("/support", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            message: text,
            device_id: identity.deviceId,
            locale,
            labels,
            ...(alId ? { al_id: alId } : {}),
            ...(activeTicket ? { issue_number: activeTicket.issueNumber } : {}),
          }),
        });
        if (res.ok) {
          const data = await res.json();
          // 1018l: Den Schlüssel aus der Antwort AUCH beim bestehenden Anliegen
          // durchreichen — hier stand vorher hart `null`. Seit die Schlüssel eine
          // 30-Tage-Frist haben (1018d), ist das der Regelfall statt eines
          // Sonderfalls: Ist der alte abgelaufen, vergibt der Server beim
          // Schreiben einen frischen und gibt ihn hier zurück. Wurde er
          // weggeworfen, behielt das Anliegen seinen toten Schlüssel und blieb
          // dauerhaft einseitig — schreiben ging, Antworten kamen nie wieder an.
          // `onSent` überschreibt nur bei einem echten Wert (`replyToken || alt`),
          // der Normalfall (Server schickt `null`, alter Schlüssel gilt weiter)
          // bleibt also unverändert. Der Anhang-Weg unten macht es schon so.
          if (activeTicket)
            onSent(activeTicket.issueNumber, typeof data.reply_token === "string" ? data.reply_token : null);
          else if (Number.isInteger(data.issue_number) && data.issue_number > 0)
            onSent(data.issue_number, typeof data.reply_token === "string" ? data.reply_token : null);
          else setSupportResult({ kind: "error", text: t("spaces.officialSupportErrSend") });
        } else if (res.status === 429) {
          setSupportResult({ kind: "error", text: t("spaces.officialSupportErrRate") });
        } else if (res.status === 409) {
          onFinalClosedRejected();
        } else {
          setSupportResult({ kind: "error", text: t("spaces.officialSupportErrSend") });
        }
        setSupportSending(false);
        return;
      }

      // 651c: Mit Anhang → 3-Schritt-Stream. (1) /support/open stellt das Issue sicher
      // (neu anlegen mit der Nachricht als Body ODER bestehendes wieder öffnen). (2) Jede
      // Datei EINZELN direkt streamen — der Browser liest den File-Body von der Platte,
      // nichts komplett im JS-Speicher; der Server reicht ihn live zu Forgejo durch.
      // (3) /support/finalize postet die Nachricht mit den Anhang-Links.
      const openRes = await fetch("/support/open", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: text,
          device_id: identity.deviceId,
          locale,
          labels,
          ...(alId ? { al_id: alId } : {}),
          ...(activeTicket ? { issue_number: activeTicket.issueNumber } : {}),
        }),
      });
      if (!openRes.ok) {
        if (openRes.status === 409) onFinalClosedRejected();
        else
          setSupportResult({
            kind: "error",
            text: openRes.status === 429 ? t("spaces.officialSupportErrRate") : t("spaces.officialSupportErrSend"),
          });
        setSupportSending(false);
        return;
      }
      const openData = await openRes.json();
      const issueNumber: number = openData.issue_number;
      const isNew: boolean = !!openData.is_new;
      const uploadToken: string =
        (typeof openData.reply_token === "string" && openData.reply_token) || activeTicket?.token || "";
      if (!Number.isInteger(issueNumber) || issueNumber <= 0 || !uploadToken) {
        setSupportResult({ kind: "error", text: t("spaces.officialSupportErrSend") });
        setSupportSending(false);
        return;
      }

      // 651c: Bei einem NEUEN Anliegen sofort ein lokales Ticket merken — das Issue
      // existiert serverseitig bereits (Nachricht = Body). Scheitert danach Upload oder
      // finalize, findet ein erneuter Sende-Versuch dieses Ticket (`activeTicket`) und
      // hängt an DASSELBE Issue an, statt ein Duplikat anzulegen. Bei Erfolg ersetzt
      // `onSent` den Platzhalter (upsert über die Issue-Nummer) durch das volle Anliegen.
      if (isNew) {
        upsertSupportTicket({
          issueNumber,
          token: uploadToken,
          state: "open",
          messages: [],
          lastTeamId: 0,
          updatedAt: new Date().toISOString(),
        });
        setSupportTicket(getSupportTicket(issueNumber));
      }

      // 1595: EIN gescheiterter Anhang beendet den Sende-Weg NICHT mehr. Vorher stieg
      // die Schleife hier aus (`return`) — und wenn der Browser statt eines Status
      // eine Ausnahme warf (`NotReadableError`, siehe oben), fiel sie sogar in den
      // äußeren `catch` und meldete „Server nicht erreichbar". Beides ist unwahr: bei
      // einem NEUEN Anliegen steht die Nachricht seit `/support/open` als Issue-Rumpf
      // auf dem Server, bei einem bestehenden holt sie das `finalize` unten nach.
      // Gezählt wird darum je Grund, gemeldet wird danach EINMAL mit Grund (P14/P16).
      const attachmentLines: string[] = [];
      let lostUnreadable = 0;
      let lostTooLarge = 0;
      let lostFailed = 0;
      for (const f of filesSnapshot) {
        // 651a: fehlt der MIME (Android content://), aus der Endung ableiten.
        const ct = f.type || (isVideoFile(f) ? "video/mp4" : "image/png");
        const out = await uploadSupportAttachment({
          file: f,
          contentType: ct,
          issueNumber,
          token: uploadToken,
        });
        if (out.kind === "ok") {
          if (out.markdown) attachmentLines.push(out.markdown);
        } else if (out.kind === "unreadable") lostUnreadable += 1;
        else if (out.kind === "too_large") lostTooLarge += 1;
        else lostFailed += 1;
      }
      const lostCount = lostUnreadable + lostTooLarge + lostFailed;

      // 1595: Auch das Abschließen darf den Weg nicht mehr über den äußeren `catch`
      // verlassen. Bei einem NEUEN Anliegen ist die Nachricht hier bereits am Server
      // — was danach kommt, ergänzt nur noch die Anhang-Links im Rumpf.
      let finalizeOk = false;
      let finalizeClosed = false;
      try {
        const finRes = await fetch(
          `/support/finalize?issue_number=${issueNumber}&token=${encodeURIComponent(uploadToken)}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              message: text,
              attachments: attachmentLines,
              is_new: isNew,
              locale,
              ...(alId ? { al_id: alId } : {}),
            }),
          },
        );
        finalizeOk = finRes.ok;
        finalizeClosed = finRes.status === 409;
      } catch {
        finalizeOk = false;
      }

      if (finalizeClosed) {
        onFinalClosedRejected();
        setSupportSending(false);
        return;
      }
      if (!finalizeOk && !isNew) {
        // Nur HIER ist wirklich nichts angekommen: an einem BESTEHENDEN Anliegen
        // entsteht die Nachricht erst durch `finalize` (`/support/open` öffnet es nur
        // wieder). Also echter Fehler, Eingabe und Anhänge bleiben stehen, erneutes
        // Senden hängt an dasselbe Anliegen an.
        setSupportResult({ kind: "error", text: t("spaces.officialSupportErrSend") });
        setSupportSending(false);
        return;
      }

      // Ab hier gilt die Nachricht als angekommen (P16) — auch wenn `finalize` bei
      // einem neuen Anliegen ausfiel: der Rumpf steht seit `/support/open`.
      onSent(issueNumber, uploadToken, attachmentLines.length);
      if (lostCount > 0) {
        // Ein Grund, nicht „ging nicht" (P14). Genau EINE Ursache → ihr Satz mit ihrer
        // Zahl; mehrere gemischt → der gemeinsame Satz mit der Gesamtzahl.
        const nurUnreadable = lostUnreadable === lostCount;
        const nurTooLarge = lostTooLarge === lostCount;
        const nurFailed = lostFailed === lostCount;
        setSupportResult({
          kind: "warn",
          text: nurUnreadable
            ? t("spaces.officialSupportSentLostUnreadable", { count: lostUnreadable })
            : nurTooLarge
              ? t("spaces.officialSupportSentLostTooLarge", { count: lostTooLarge, limit: SUPPORT_MAX_FILE_LABEL })
              : nurFailed
                ? t("spaces.officialSupportSentLostUpload", { count: lostFailed })
                : t("spaces.officialSupportSentLostMixed", { count: lostCount }),
        });
      }
    } catch {
      setSupportResult({ kind: "error", text: t("spaces.officialSupportErrNetwork") });
    }
    setSupportSending(false);
  };

  // 566b: Team-Antworten abrufen, solange ein Ticket aktiv ist. Schmaler Server-Check
  // /support/replies gibt NUR die Antworten genau dieses Tickets zurück und prüft das
  // Token. Gentle Poll alle 25 s, solange der Support-Chat offen ist.
  //
  // 924: Nur solange die App auch WIRKLICH zu sehen ist. Der Support-Chat ist ein
  // eigener Screen und blieb sonst auch im Hintergrund am Abrufen — Verkehr für eine
  // Ansicht, die niemand anschaut. Jeder Abruf wird zentral vermerkt
  // (`noteSupportTicketChecked`), damit der Hintergrund-Abruf dieses Anliegen nicht
  // gleich noch einmal abfragt.
  useEffect(() => {
    const ticket = supportTicket;
    if (!ticket || !ticket.token) return;
    let cancelled = false;
    // 2043: Der Takt muss sich selbst abstellen können. Ein verschollenes Anliegen
    // erkennt der Poll erst WÄHREND er läuft (der dritte Fehlgriff fällt mitten im
    // Takt), und `misses` steht nicht in den Abhängigkeiten dieses Effekts — der
    // Effekt wird also nicht neu aufgesetzt. Darum hält er den Taktgeber selbst in
    // der Hand statt ihn nur am Ende zurückzugeben.
    //
    // NICHT OFFENSICHTLICH — warum `stopped` und nicht bloß `clearInterval`: Der
    // erste `poll()` läuft los, BEVOR der Taktgeber gesetzt ist, und sein Riegel
    // greift noch synchron (er liest nur den Speicher). Ohne diese Merkung setzte
    // die Zeile darunter den 25-s-Takt trotzdem noch auf, nachdem er schon
    // abbestellt war.
    let iv: ReturnType<typeof setInterval> | null = null;
    let stopped = false;
    const stop = () => {
      stopped = true;
      if (iv) { clearInterval(iv); iv = null; }
    };
    const poll = async () => {
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      // 2043: Verschollen = der Server kennt den Antwort-Schlüssel nicht mehr. Dann
      // ist dieser Abruf eine Frage, auf die nie wieder eine andere Antwort kommt —
      // also gar nicht erst stellen. Frisch aus dem Speicher gelesen, weil der
      // Hintergrund-Abruf den Zähler ebenfalls hochzählt.
      const stored = getSupportTicket(ticket.issueNumber);
      if (stored && supportTicketDetached(stored)) { stop(); return; }
      try {
        const res = await fetch(
          `/support/replies?issue_number=${ticket.issueNumber}&token=${encodeURIComponent(ticket.token)}`,
        );
        if (cancelled) return;
        if (!res.ok) {
          // 2043: Bis hierher fiel ein Fehlschlag stumm unter den Tisch — der Chat
          // zählte weder den Versuch noch den Fehlgriff. Ein Anliegen ohne
          // Schlüssel lief damit alle 25 s in denselben 404, ohne je „Ruht" zu
          // erreichen. 404/403 („kennt der Server nicht") zählt als Fehlgriff, alles
          // andere (Bremse 429, Server-Fehler) nur als Versuch — wie im geteilten
          // Abruf (`refreshSupportTicket`).
          if (res.status === 404 || res.status === 403) {
            const next = noteSupportTicketMiss(ticket.issueNumber);
            if (next) {
              if (supportTicketDetached(next)) stop();
              // In die Ansicht spiegeln, damit der Hinweis „Ruht" ohne Umweg über
              // einen Neuaufbau erscheint (der Zähler steht sonst nur im Speicher).
              setSupportTicket((prev) =>
                prev && prev.issueNumber === next.issueNumber
                  ? { ...prev, checkedAt: next.checkedAt, misses: next.misses }
                  : prev,
              );
            }
          } else {
            noteSupportTicketChecked(ticket.issueNumber);
          }
          return;
        }
        const data = await res.json();
        if (cancelled || !data?.ok) return;
        noteSupportTicketChecked(ticket.issueNumber);
        const replies: Array<{ id: number; body: string; created_at: string }> = Array.isArray(data.replies)
          ? data.replies
          : [];
        const nextState: "open" | "closed" = data.state === "closed" ? "closed" : "open";
        // 990: „endgültig abgeschlossen" beurteilt allein der Server.
        const nextFinal = data.final === true;
        setSupportTicket((prev) => {
          if (!prev || prev.issueNumber !== ticket.issueNumber) return prev;
          const knownTeamIds = new Set(prev.messages.filter((m) => m.from === "team").map((m) => m.id));
          const newTeam: SupportMsg[] = replies
            .filter((r) => !knownTeamIds.has(String(r.id)))
            .map((r) => ({
              id: String(r.id),
              from: "team" as const,
              text: String(r.body || ""),
              ts: r.created_at || new Date().toISOString(),
            }));
          if (newTeam.length === 0 && nextState === prev.state && nextFinal === (prev.finalClosed === true)) {
            return prev;
          }
          const maxId = replies.reduce((m, r) => Math.max(m, r.id || 0), prev.lastTeamId);
          const newestTeamTs = newTeam.reduce((ts, m) => (m.ts > ts ? m.ts : ts), prev.updatedAt);
          const merged: SupportTicket = {
            ...prev,
            state: nextState,
            // 990: immer setzen — ein wieder geöffnetes Anliegen muss die Sperre
            // auch wieder verlieren (Regel 6).
            finalClosed: nextFinal,
            lastTeamId: maxId,
            messages: [...prev.messages, ...newTeam],
            updatedAt: newTeam.length ? newestTeamTs : prev.updatedAt,
            // 924: Der Abruf-Vermerk muss mitwandern, sonst überschreibt dieser
            // Schreibvorgang den gerade gesetzten Zeitstempel wieder mit dem alten.
            checkedAt: Date.now(),
            misses: 0,
          };
          // 570b: in die gemeinsame Anliegen-Liste zurückschreiben (Übersicht sieht
          // Status/letzte Antwort), nicht mehr in den Alt-Einzel-Schlüssel.
          upsertSupportTicket(merged);
          // 625j: `lastTeamId` ist hier mitgewandert (Chat offen = gelesen) — Profil-
          // Punkt/Übersicht über das app-weite Signal aktualisieren.
          notifySupportUnreadChanged();
          return merged;
        });
      } catch {
        // Netz-Aussetzer: nächster Poll versucht es erneut. Den VERSUCH aber
        // vermerken (2043) — sonst hielte der Hintergrund-Abruf dasselbe Anliegen
        // sofort wieder für fällig und fragte gleich noch einmal nach.
        noteSupportTicketChecked(ticket.issueNumber);
      }
    };
    poll();
    // Der 25-s-Takt gilt nur für ein LAUFENDES Anliegen. Ein geschlossenes fragt
    // beim Öffnen genau EINMAL nach und danach nicht mehr — 990 braucht diesen einen
    // Abruf, damit die Sperre sofort stimmt (ob es endgültig zu ist, weiß nur der
    // Server) und eine Wiedereröffnung auffällt. Vorher wurde ein geschlossenes
    // Anliegen gar nicht abgefragt. Den Rest macht der sparsame Hintergrund-Abruf.
    if (ticket.state !== "closed" && !stopped) iv = setInterval(poll, 25000);
    return () => {
      cancelled = true;
      stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supportTicket?.issueNumber, supportTicket?.token, supportTicket?.state]);

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
      <AppHeader
        title={t("help.supportChat")}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />

      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}>
        <div className="space-y-4 max-w-lg mx-auto">
          {/* Öffentlichkeits-Hinweis */}
          {!supportHintDismissed && (
            <div className="bg-warning-soft border border-warning/30 rounded-xl px-3 py-2 flex items-start gap-2">
              <Info size={14} className="text-warning shrink-0 mt-0.5" aria-hidden="true" />
              <div className="flex-1 text-[11px] text-warning leading-relaxed">
                {t("spaces.officialSupportPublicWarn")}
              </div>
              {/* Wegklicken ist „leise" (0.1.7), nicht die Warn-Bedeutung der
                  Box: der Ghost-Knopf trägt keine Bedeutungs-Farbe. Eine weiche
                  Warn-Fläche wäre hier ohnehin unsichtbar — sie läge auf der
                  gleichfarbigen Fläche der Box. */}
              <Button
                variant="ghost"
                size="icon"
                onClick={dismissSupportHint}
                className="-my-1"
                aria-label={t("spaces.officialSupportDismissHint")}
              >
                <X size={14} aria-hidden="true" />
              </Button>
            </div>
          )}

          {/* Einleitung */}
          <div className="text-center py-2">
            <div className="w-14 h-14 rounded-full bg-accent-soft flex items-center justify-center mx-auto mb-3">
              <MessageCircle size={24} className="text-accent" aria-hidden="true" />
            </div>
            <h3 className="text-sm font-bold mb-1">{t("spaces.officialSupportHeading")}</h3>
            <p className="text-xs text-fg-muted leading-relaxed max-w-xs mx-auto">
              {t("spaces.officialSupportIntro")}
            </p>
          </div>

          {/* Kopfzeile über dem Verlauf: links, WELCHES Anliegen offen ist, rechts die
              Wege hinaus.

              Sie steht auch im LEEREN Chat — dort trägt sie nur „Meine Anliegen", und
              genau dort ist der Knopf am wichtigsten: seit der Chat immer neu beginnt
              (Support #112), ist die Übersicht der einzige Weg zurück in einen
              bestehenden Faden, und aus dem Chat heraus führte bis dahin keiner dorthin
              — man musste erst zurück ins Hilfe-Menü. Der Wunsch kam von Aras im selben
              Anliegen: „Im Chat hier ist ein Knopf für neues Anliegen. Rechts davon
              würde sehr gut ‚meine Anliegen‘ passen."

              Beschriftung ist bewusst dieselbe wie im Hilfe-Menü (`help.myTickets`):
              gleicher Ort, gleiches Wort. */}
          {(hatVerlauf || onOpenTickets) && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              {supportTicket && hatVerlauf && (
                <span className="text-[11px] text-fg-muted">
                  {t("spaces.officialSupportTicketLabel", { number: supportTicket.issueNumber })}
                </span>
              )}
              {/* `ms-auto`: beim Umbruch auf schmalen Schirmen bleibt die Knopf-Gruppe
                  am Zeilenende stehen, statt nach links zu springen. */}
              <div className="flex items-center gap-2 ms-auto">
                {/* Kein Verweis, sondern eine Handlung: `startNewTicket` legt
                    das laufende Anliegen weg und öffnet die leere Meldung. Also
                    ein Knopf (0.1.7) statt unterstrichener Akzent-Schrift, deren
                    `hover:text-accent` sich selbst setzte. Derselbe Knopf für
                    dieselbe Sache steht schon im Schluss-Hinweis weiter unten —
                    beide jetzt `secondary`. Im leeren Chat fällt er weg: dort
                    wäre er ein Knopf, der nichts tut. */}
                {hatVerlauf && (
                  <Button variant="secondary" size="sm" onClick={startNewTicket}>
                    {t("spaces.officialSupportNewTicket")}
                  </Button>
                )}
                {onOpenTickets && (
                  <Button variant="secondary" size="sm" onClick={onOpenTickets}>
                    {t("help.myTickets")}
                  </Button>
                )}

              </div>
            </div>
          )}

          {/* 566b: Gesprächsverlauf — eigene Nachrichten und Team-Antworten als
              Sprechblasen, nach Zeit sortiert. */}
          {supportTicket && hatVerlauf && (
            <div className="space-y-3">
              <ul className="space-y-2" aria-label={t("spaces.officialSupportConversationLabel")}>
                {[...supportTicket.messages]
                  .sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0))
                  .map((m) => (
                    <li key={m.id} className={`flex ${m.from === "me" ? "justify-end" : "justify-start"}`}>
                      <div
                        className={`max-w-[85%] rounded-2xl px-3 py-2 text-sm leading-relaxed break-words ${
                          m.from === "me"
                            ? "bg-accent text-accent-fg rounded-br-sm"
                            : "bg-surface border border-line text-fg rounded-bl-sm"
                        }`}
                      >
                        {m.from === "team" && (
                          <div className="text-[10px] font-semibold text-accent mb-0.5">
                            {t("spaces.officialSupportTeamLabel")}
                          </div>
                        )}
                        {/* Beide Seiten reiner Text: Umbrüche bleiben, sonst nichts. Team-
                            Antworten kommen aus Forgejo — fremder Text, den wir nicht
                            kontrollieren. Ein nicht-klickbarer Link lockt niemanden auf eine
                            Betrugsseite; darum wird hier bewusst nicht formatiert
                            (0 App Module.md 0.1.28). */}
                        {/* 990: Der Endgültig-Marker wird beim Anzeigen weggeschnitten.
                            Neue Antworten kommen schon ohne ihn (der Server filtert),
                            Anliegen aus der Zeit davor liegen aber noch MIT ihm im
                            lokalen Speicher — und hier steht reiner Text, ein HTML-
                            Kommentar verschwindet also nicht von selbst. */}
                        <div className="whitespace-pre-wrap">{stripSupportFinalMarker(m.text)}</div>
                        {/* 657b: Zeitstempel wie im Messenger — Uhrzeit, plus Datum wenn
                            nicht von heute. `title`/`aria-label` tragen den vollen Zeitpunkt
                            für Screenreader. */}
                        {(() => {
                          const stamp = formatSupportTimestamp(m.ts);
                          if (!stamp.short) return null;
                          return (
                            <div
                              className={`text-[10px] mt-1 text-end ${
                                m.from === "me" ? "text-accent" : "text-fg-muted"
                              }`}
                              title={stamp.full}
                              aria-label={stamp.full}
                            >
                              {stamp.short}
                            </div>
                          );
                        })()}
                      </div>
                    </li>
                  ))}
              </ul>
              {supportTicket.state === "open" && supportTicket.messages.some((m) => m.from === "team") === false && (
                <p className="text-[11px] text-fg-muted text-center">{t("spaces.officialSupportWaiting")}</p>
              )}
            </div>
          )}

          {/* 618: Ein nach der Team-Antwort geschlossenes Anliegen wird NICHT gesperrt.
              Es ist „dasselbe" Anliegen — der Nutzer nimmt es durch erneutes Schreiben
              wieder auf (der Server öffnet das Issue dann wieder). Hinweis bleibt, die
              Eingabe darunter bleibt sichtbar. */}
          {supportTicket && supportTicket.state === "closed" && !supportFinalClosed && !supportDetached && (
            <div className="bg-warning-soft border border-warning/30 rounded-xl px-3 py-2 flex items-start gap-2">
              <Info size={14} className="text-warning shrink-0 mt-0.5" aria-hidden="true" />
              <p className="flex-1 text-[11px] text-warning leading-relaxed">
                {t("spaces.officialSupportReopenHint")}
              </p>
            </div>
          )}

          {/* 1018l: Der Antwort-Schlüssel ist abgelaufen (30-Tage-Frist aus 1018d) —
              die App kommt an NEUE Antworten nicht mehr heran. Ohne diesen Hinweis
              stünde der Faden einfach still da: lesbar, beschreibbar, aber ohne dass
              je wieder etwas ankommt, und in der Übersicht bis 1018l sogar weiter mit
              „Wartet auf Antwort".

              Steht ANSTELLE des Wieder-aufnehmen-Hinweises darüber, nicht zusätzlich:
              beide enden im selben Rat („schreib einfach weiter"), zwei gestapelte
              Kästen mit derselben Aussage sind nur Lärm. Dieser hier sagt mehr, also
              gewinnt er.

              Ton `info`, nicht `warning`: es ist nichts kaputt und nichts verloren —
              der Verlauf steht vollständig, Schreiben führt den Faden fort. Eine
              Warnfarbe würde einen Schaden behaupten, den es nicht gibt.

              Die Eingabe darunter bleibt (anders als bei `finalClosed`) — sie ist
              genau der Weg aus diesem Zustand heraus. */}
          {/* Ansage-Bereich außen wie beim endgültigen Abschluss: der Hinweis kann
              auch nachträglich auftauchen, während der Faden offen vor einem liegt
              (der Hintergrund-Abruf zählt den dritten Fehlgriff voll) — dann muss die
              Sprachausgabe ihn ansagen. Der Bereich steht vorher schon da (0.1.64),
              sonst bliebe der Hinweis beim Erscheinen stumm. */}
          <LiveRegion tone="polite">
            {supportDetached && (
              <NoticeBox tone="info" icon={<Info size={14} />}>
                {t("spaces.officialSupportDetachedNotice")}
              </NoticeBox>
            )}
          </LiveRegion>

          {/* 990: ENDGÜLTIG abgeschlossen — hier liest niemand mehr mit, deshalb ist die
              Eingabe darunter weg (nicht nur ausgegraut). Der Verlauf bleibt vollständig
              stehen, gesperrt wird nur das Schreiben. Der Weg zum neuen Anliegen steht
              direkt IM Hinweis, damit niemand erst oben im Verlauf danach suchen muss. */}
          {/* Der Ansage-Bereich liegt außen: die Box ersetzt die Eingabe und taucht auch
              nachträglich auf (409 nach dem Absenden aus einem alten Tab) — dann muss
              die Sprachausgabe sie ansagen. Er steht vorher schon da (0.1.64), sonst
              bliebe sie stumm. Die Box selbst ist der kanonische Hinweis-Baustein
              (0.1.12), kein Eigenbau-Kasten. */}
          <LiveRegion tone="polite">
            {supportFinalClosed && (
              <NoticeBox tone="warning" icon={<Info size={14} />}>
                <div className="space-y-2">
                  <p>{t("spaces.officialSupportClosedFinalNotice")}</p>
                  {/* „Leise" (0.1.7) statt weich-amber: eine weiche Warn-Fläche läge auf
                      der gleichfarbigen Fläche der Box und wäre unsichtbar. */}
                  <Button variant="secondary" size="sm" onClick={startNewTicket}>
                    {t("spaces.officialSupportNewTicket")}
                  </Button>
                </div>
              </NoticeBox>
            )}
          </LiveRegion>

          {/* Datei-Vorschau — 651a: Foto als Bild-Kachel, Video als stummes Vorschau-
              Video (erster Frame). Bei unbekanntem MIME (Android content://-URI ohne
              File.type) faellt es auf die Bild-Kachel zurueck; ein Video zeigt dann
              nur kein Standbild, bleibt aber entfernbar. */}
          {supportPendingFiles.length > 0 && (
            <div className="flex gap-2 overflow-x-auto pb-1">
              {supportPendingFiles.map((f, i) => (
                <div key={`${f.name}-${i}`} className="relative shrink-0">
                  {isVideoFile(f) ? (
                    <video
                      src={URL.createObjectURL(f)}
                      muted
                      playsInline
                      preload="metadata"
                      aria-label={f.name}
                      /* bg-black bleibt: Letterbox-Flaeche hinter dem Standbild —
                         Inhalt, keine Theme-Flaeche (0.1.27). */
                      className="h-14 w-14 object-cover rounded-lg border border-line bg-black"
                      onLoadedMetadata={(e) => URL.revokeObjectURL((e.target as HTMLVideoElement).src)}
                    />
                  ) : (
                    <img
                      src={URL.createObjectURL(f)}
                      alt={f.name}
                      className="h-14 w-14 object-cover rounded-lg border border-line"
                      onLoad={(e) => URL.revokeObjectURL((e.target as HTMLImageElement).src)}
                    />
                  )}
                  <button
                    onClick={() => removeSupportPendingFile(i)}
                    className="absolute -top-1.5 -end-1.5 w-11 h-11 -m-3 flex items-center justify-center focus-visible:ring-2 focus-visible:ring-danger rounded-full"
                    aria-label={t("spaces.officialSupportRemoveScreenshot", { name: f.name })}
                  >
                    <span className="w-5 h-5 bg-surface-2 hover:bg-danger rounded-full flex items-center justify-center text-danger-fg">
                      <X size={10} aria-hidden="true" />
                    </span>
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* 619: „Technische Infos & Diagnose beilegen" — ein ausklappbarer Bereich.
              Alle Schalter darin bleiben dauerhaft (einmal an, bleibt an). Beim Senden
              geht das Gewählte automatisch mit (kein eigener Anhäng-Knopf mehr); die
              Vorschau zeigt vorher den fertigen, kennungs-freien Text. Diagnose legt
              nur NEUES seit dem letzten Senden bei (Wasserzeichen). */}
          {/* Der Aufklapper sitzt IN einer Karte → Variante `inline` (0.1.36).
              Pfeil, Auf-/Zu-Geste, `aria-expanded` und die Verbindung zum Inhalt
              (`aria-controls`) gehoeren dem Baustein; der Stand steht als
              `summary` in der Titelzeile, zugeklappt lesbar. */}
          {/* 990: Bei einem endgültig abgeschlossenen Anliegen ist auch dieser Bereich
              weg. Er stellt nur zusammen, was beim SENDEN mitgeht — ohne Eingabe darunter
              wäre er eine Vorbereitung für etwas, das nicht mehr stattfinden kann. */}
          {!supportFinalClosed && (
          <div className="bg-surface border border-line rounded-xl px-3 py-2.5">
            <CollapsibleSection
              variant="inline"
              title={t("spaces.officialSupportAttachSection")}
              // `summary` ist der KURZE Stand rechts in der Titelzeile (0.1.36) —
              // die alte Zweitzeile war ein ganzer Satz und wuerde auf schmalen
              // Schirmen bis zur Unlesbarkeit abgeschnitten. Der erklaerende Teil
              // steht jetzt aufgeklappt darunter.
              summary={
                attachCount > 0
                  ? t("spaces.officialSupportAttachSummaryShort", { count: attachCount })
                  : t("spaces.officialSupportAttachSummaryNoneShort")
              }
              isOpen={attachOpen}
              onToggle={() => setAttachOpen((o) => !o)}
            >
              <div className="space-y-3 border-t border-line pt-3">
                <p className="text-[11px] text-fg-muted">
                  {attachCount > 0
                    ? t("spaces.officialSupportAttachSummary", { count: attachCount })
                    : t("spaces.officialSupportAttachSummaryNone")}
                </p>
                {/* Technische Infos — Schalter bleibt dauerhaft, darunter die sichtbare
                    Liste dessen, was mitgeht (keine Nutzer-/Geräte-Kennung, keine IP). */}
                <div>
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex-1">
                      <div className="text-sm text-fg font-medium">
                        {t("spaces.officialSupportTechInfoToggle")}
                      </div>
                      <div className="text-[11px] text-fg-muted leading-relaxed mt-0.5">
                        {t("spaces.officialSupportTechInfoDesc")}
                      </div>
                    </div>
                    <Toggle
                      checked={supportAttachTechInfo}
                      onChange={setSupportAttachTechInfo}
                      aria-label={t("spaces.officialSupportTechInfoToggle")}
                    />
                  </div>
                  <ul className="mt-2 pt-2 border-t border-line space-y-1 text-[11px]">
                    {(() => {
                      const ti = getTechInfo();
                      const rows: Array<[string, string]> = [
                        [t("spaces.officialSupportTechInfoOs"), ti.os],
                        [
                          t("spaces.officialSupportTechInfoDevice"),
                          ti.deviceType === "mobile"
                            ? t("spaces.officialSupportTechInfoDeviceMobile")
                            : t("spaces.officialSupportTechInfoDevicePc"),
                        ],
                        [t("spaces.officialSupportTechInfoAppVersion"), ti.appVersion],
                        [t("spaces.officialSupportTechInfoPlatform"), ti.platform],
                      ];
                      // 658b: Handy-Modell nur, wenn die native Hülle es liefert.
                      if (ti.deviceModel) {
                        rows.splice(2, 0, [
                          t("spaces.officialSupportTechInfoDeviceModel"),
                          ti.deviceModel,
                        ]);
                      }
                      // 799: Speicher-Zusage + Belegung — sichtbar, was mitgeht.
                      {
                        const grant =
                          ti.storagePersisted === true
                            ? t("spaces.officialSupportTechInfoStoragePersisted")
                            : ti.storagePersisted === false
                              ? t("spaces.officialSupportTechInfoStorageNotPersisted")
                              : t("spaces.officialSupportTechInfoStorageUnknown");
                        rows.push([
                          t("spaces.officialSupportTechInfoStorage"),
                          ti.storageUsageMb !== null && ti.storageQuotaMb !== null
                            ? `${grant} · ${t("spaces.officialSupportTechInfoStorageUsage", { used: ti.storageUsageMb, quota: ti.storageQuotaMb })}`
                            : grant,
                        ]);
                      }
                      return rows.map(([label, value]) => (
                        <li key={label} className="flex justify-between gap-3">
                          <span className="text-fg-muted">{label}</span>
                          <span className="text-fg-muted text-end break-all">{value}</span>
                        </li>
                      ));
                    })()}
                  </ul>
                </div>

                {/* 637c: EIN Schalter „Diagnose mitsenden". Er entscheidet nur, OB die
                    Aufzeichnungen beim Senden beigelegt werden. WELCHE Kategorien
                    aufgezeichnet werden, wählt der Nutzer getrennt in Hilfe → Diagnose
                    (Aras, #29). Beigelegt wird nur das Neue seit dem letzten Senden. */}
                <div className="pt-1">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex-1">
                      <div className="text-sm text-fg font-medium">
                        {t("spaces.officialSupportDiagSendToggle")}
                      </div>
                      <div className="text-[11px] text-fg-muted leading-relaxed mt-0.5">
                        {t("spaces.officialSupportDiagSendDesc")}
                      </div>
                    </div>
                    <Toggle
                      checked={supportAttachDiag}
                      onChange={setSupportAttachDiag}
                      aria-label={t("spaces.officialSupportDiagSendToggle")}
                    />
                  </div>
                  {/* Nur-lesender Hinweis, wie viele Kategorien in Hilfe → Diagnose an
                      sind — die Auswahl selbst passiert dort, nicht hier. */}
                  {supportAttachDiag && (
                    <div className="text-[11px] text-fg-muted mt-2 pt-2 border-t border-line">
                      {diagSummary.on > 0
                        ? t("spaces.officialSupportDiagSendCount", {
                            on: diagSummary.on,
                            total: diagSummary.total,
                          })
                        : t("spaces.officialSupportDiagSendNone")}
                    </div>
                  )}
                </div>

                {/* 959: „Meine Einstellungen beilegen" — dritter dauerhafter Schalter.
                    Gleiche Behandlung wie der Technik-Schalter (Aras: „wird dann genau so
                    gut angezeigt was da steht"): darunter die sichtbare Werte-Liste, damit
                    der Nutzer im Klartext liest, was mitgeht, BEVOR er sendet. Labels und
                    Werte kommen fertig aus `getSettingsInfo()` und stehen wortgleich im
                    gesendeten Block — nur so ist die Liste wirklich die Vorschau des
                    Anhangs und nicht bloss eine Beschreibung davon. */}
                <div className="pt-1">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex-1">
                      <div className="text-sm text-fg font-medium">
                        {t("spaces.officialSupportSettingsToggle")}
                      </div>
                      <div className="text-[11px] text-fg-muted leading-relaxed mt-0.5">
                        {t("spaces.officialSupportSettingsDesc")}
                      </div>
                    </div>
                    <Toggle
                      checked={supportAttachSettings}
                      onChange={setSupportAttachSettings}
                      aria-label={t("spaces.officialSupportSettingsToggle")}
                    />
                  </div>
                  <div className="mt-2 pt-2 border-t border-line space-y-2">
                    {SETTINGS_GROUPS.map((group) => {
                      const groupRows = settingsRows.filter((r) => r.group === group.id);
                        if (!groupRows.length) return null;
                      return (
                        <div key={group.id}>
                          {/* Gruppen-Ueberschrift als echte Ueberschrift (Ebene unter dem
                              h3 der Support-Kopfzeile), damit der Screenreader die Liste
                              gegliedert vorliest statt als eine lange Aufzaehlung. */}
                          <h4 className="text-[11px] text-fg-muted font-medium">{group.title}</h4>
                          <ul className="space-y-1 text-[11px]">
                            {groupRows.map((r) => (
                              <li key={r.label} className="flex justify-between gap-3">
                                <span className="text-fg-muted">{r.label}</span>
                                {/* `break-words` statt `break-all` wie in der Technik-Liste: die
                                    Werte sind hier deutsche Sätze („Persönliches: alle · Adresse:
                                    ausgewählte …"), die sonst mitten im Wort umbrechen. */}
                                <span className="text-fg-muted text-end break-words">{r.value}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Vorschau: der fertige, kennungs-freie Text, der beim Senden
                    mitgeht. Ablesefeld (0.1.46) statt eines gesperrten
                    Textfeldes — die Beschriftung und der leere Fall gehoeren
                    jetzt dem Baustein, der Kopier-Knopf kommt von dort. */}
                <div className="pt-1">
                  <ReadoutField
                    value={attachmentPreview}
                    label={t("spaces.officialSupportAttachPreviewLabel")}
                    emptyText={t("spaces.officialSupportAttachPreviewEmpty")}
                    rows={8}
                  />
                </div>
              </div>
            </CollapsibleSection>
          </div>
          )}

          {/* 618: Eingabe bleibt bei einem nach der Team-Antwort geschlossenen Anliegen
              sichtbar, damit es sich durch erneutes Schreiben wieder aufnehmen lässt.
              990: Bei einem ENDGÜLTIG abgeschlossenen Anliegen ist sie weg — Feld,
              Anhang-Knopf und Senden-Knopf verschwinden ganz. Ein gesperrtes Feld
              stehen zu lassen wäre eine Einladung, die ins Leere führt. */}
          {!supportFinalClosed && (
            <div>
              {/* multiple: mehrere Fotos in EINER Auswahl. Der Handler haengt an die
                  bestehende Auswahl an und kappt bei SUPPORT_MAX_FILES, mehrfaches
                  Antippen bleibt also moeglich. Bei leerem e.target.files (defensiv,
                  alter Android-WebView-Picker-Fall) macht der Handler nichts -> kein
                  verschwindendes Bild. Gleicher Picker wie NestSection (Wolke). */}
              <input
                ref={supportFileInputRef}
                type="file"
                accept="image/*,video/*"
                multiple
                onChange={handlePickSupportFiles}
                className="hidden"
              />
              <TextField
                form="multiline"
                id="support-message-input"
                value={supportInput}
                onChange={(v) => {
                  setSupportInput(v);
                  if (supportResult) setSupportResult(null);
                }}
                ariaLabel={t("spaces.officialSupportHeading")}
                placeholder={
                  supportTicket ? t("spaces.officialSupportReplyPlaceholder") : t("spaces.officialSupportPlaceholder")
                }
                disabled={supportSending}
                rows={5}
                size="sm"
              />
              <div className="flex items-center gap-2 mt-2">
                <button
                  onClick={() => supportFileInputRef.current?.click()}
                  disabled={supportSending || supportPendingFiles.length >= SUPPORT_MAX_FILES}
                  className="min-w-[44px] min-h-[44px] flex items-center justify-center bg-surface hover:bg-surface-2 disabled:opacity-40 rounded-xl text-fg-muted transition-all focus-visible:ring-2 focus-visible:ring-accent"
                  aria-label={t("spaces.officialSupportAttach")}
                  title={t("spaces.officialSupportAttachTitle")}
                >
                  <Paperclip size={18} aria-hidden="true" />
                </button>
                <Button
                  onClick={handleSendSupport}
                  disabled={(!supportInput.trim() && supportPendingFiles.length === 0) || supportSending}
                  className="flex-1"
                >
                  <Send size={16} aria-hidden="true" />
                  {supportSending ? t("spaces.officialSupportSending") : t("spaces.officialSupportSend")}
                </Button>
              </div>
            </div>
          )}

          {/* Ansage-Bereiche stehen vorher schon da (0.1.64): das Ergebnis kommt nach dem
              Senden — sonst bliebe es beim Erscheinen stumm. */}
          {/* Fehler — nichts ist rausgegangen. */}
          <LiveRegion tone="assertive">
            {supportResult?.kind === "error" && (
              <NoticeBox tone="danger">{supportResult.text}</NoticeBox>
            )}
          </LiveRegion>

          <LiveRegion tone="polite">
            {/* 1595: Angekommen, aber ein Anhang blieb zurück. Eigener Ton zwischen den
                beiden anderen — rot wäre unwahr (die Nachricht steht am Anliegen), grün
                genauso (etwas fehlt). `polite`, nicht `assertive`: es ist kein
                Fehlschlag, aber die Sprachausgabe muss es trotzdem vorlesen. */}
            {supportResult?.kind === "warn" && (
              <NoticeBox tone="warning">{supportResult.text}</NoticeBox>
            )}

            {/* 569b: Bestätigung nach „gesendet und gelöscht" */}
            {supportResult?.kind === "success" && (
              <NoticeBox tone="accent">{supportResult.text}</NoticeBox>
            )}
          </LiveRegion>
        </div>
      </div>
    </div>
  );
}
