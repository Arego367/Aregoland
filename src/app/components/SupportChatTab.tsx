import { useState, useRef, useCallback, useEffect, useMemo } from "react";
import type { ComponentPropsWithoutRef } from "react";
import { useTranslation } from "react-i18next";
import { MessageCircle, Info, X, Paperclip, Send, ChevronDown, ChevronUp } from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import i18n from "@/i18n/i18n";
import AppHeader from "./AppHeader";
import Button from "./Button";
import Toggle from "./Toggle";
import { loadAlId, type UserIdentity } from "@/app/auth/identity";
import {
  buildSupportDiagnostics,
  commitSupportDiagnosticsSent,
  buildTechInfoBlock,
  getTechInfo,
  diagnosticsEnabledSummary,
  type ProbeId,
} from "@/app/lib/diagnostics";
import {
  type SupportMsg,
  type SupportTicket,
  getSupportTicket,
  latestSupportTicket,
  upsertSupportTicket,
  markSupportTicketRead,
  notifySupportUnreadChanged,
} from "@/app/lib/supportTickets";

/**
 * 570a — Support-Chat. Aus dem Aregoland-Official-Raum (6.10, SpacesScreen) in die
 * Hilfe herausgelöst: der Support lebt jetzt nur noch unter Hilfe → Support-Chat,
 * der Official-Raum bleibt reines öffentliches Schaufenster (ohne Support). Funktion
 * unverändert: Senden, Team-Antworten, Technik-Schalter (565f), Screenshots.
 *
 * Server-Pfad: jede Meldung legt ein anonymes Issue im Open-Source-Repo
 * Aregoland/aregoland (Forgejo) an — bewusster, gedeckelter Server-Kanal. KEINE
 * AL-ID/Geräte-ID in der Verknüpfung: das Gerät merkt sich LOKAL Ticket-Nummer +
 * Geheimnis/Token (566b) und ruft damit über den schmalen Check /support/replies
 * NUR die Antworten genau dieses einen Tickets ab.
 */

const SUPPORT_HINT_DISMISSED_KEY = "aregoland_support_hint_dismissed";
// 619: Wahl des „Technische Infos beilegen"-Schalters merken. Einmal an, bleibt an,
// bis der Nutzer ihn selbst wieder ausschaltet (Aras: „einmal eingeschaltet, weiß ich
// das für immer"). Default weiter AUS (kein Schlüssel = aus).
const SUPPORT_ATTACH_TECHINFO_KEY = "aregoland_support_attach_techinfo";
// 637c: EIN dauerhafter Schalter „Diagnose mitsenden" — er entscheidet nur, OB die
// (in der Diagnose-Einstellung eingeschalteten) Aufzeichnungen beim Senden beigelegt
// werden. Die AUSWAHL, welche Kategorien aufgezeichnet werden, lebt ausschließlich in
// Hilfe → Diagnose (Aras, #29: „was wird protokolliert" vs. „mitsenden ja/nein"
// getrennt). Default AUS (kein Schlüssel = aus).
const SUPPORT_ATTACH_DIAG_KEY = "aregoland_support_attach_diag";
// 651c: Grenzen auf volle 1 GB pro Anhang, bis 20 Anhaenge, Fotos UND Videos. Der
// Support-Kanal geht bewusst ueber den Server (als Forgejo-Meldung), ist KEIN P2P-Fall
// der eisernen Server-Regel. Anhaenge werden EINZELN gestreamt (nicht mehr als base64 in
// EINEM Body): pro Datei ein direkter Upload ueber /support/attachment, den der Server
// live zu Forgejo durchreicht (nichts komplett im RAM, 'Server bleibt klein'). Muss mit
// signaling-server/server.js (SUPPORT_MAX_ATTACHMENT_BYTES / MAX_FILES), Forgejo (app.ini
// [attachment] MAX_SIZE=1024/MAX_FILES=20) und nginx (client_max_body_size auf /support)
// zusammenpassen.
const SUPPORT_MAX_FILES = 20;
const SUPPORT_MAX_FILE_BYTES = 1024 * 1024 * 1024;

// 657a: Team-Antworten kommen als Markdown (fett, Listen, Code, Links). In der
// Sprechblase gerendert statt roh angezeigt — gleiche Formatierung wie im Bedienungs-
// Reader (react-markdown + remark-gfm), aber kompakter (enge Abstände, Farben erben
// vom Blasen-Text). Nur Team-Blasen; eigene Nachrichten bleiben roher Text.
const supportMarkdownComponents = {
  p: (props: ComponentPropsWithoutRef<"p">) => (
    <p className="my-1.5 first:mt-0 last:mb-0 leading-relaxed" {...props} />
  ),
  ul: (props: ComponentPropsWithoutRef<"ul">) => (
    <ul className="list-disc list-outside ps-5 my-1.5 space-y-1" {...props} />
  ),
  ol: (props: ComponentPropsWithoutRef<"ol">) => (
    <ol className="list-decimal list-outside ps-5 my-1.5 space-y-1" {...props} />
  ),
  li: (props: ComponentPropsWithoutRef<"li">) => <li className="leading-relaxed" {...props} />,
  a: (props: ComponentPropsWithoutRef<"a">) => (
    <a className="text-blue-300 underline hover:text-blue-200" target="_blank" rel="noreferrer" {...props} />
  ),
  strong: (props: ComponentPropsWithoutRef<"strong">) => (
    <strong className="font-semibold" {...props} />
  ),
  em: (props: ComponentPropsWithoutRef<"em">) => <em className="italic" {...props} />,
  code: (props: ComponentPropsWithoutRef<"code">) => (
    <code className="bg-black/30 text-emerald-200 px-1 py-0.5 rounded text-[0.85em] break-words" {...props} />
  ),
  pre: (props: ComponentPropsWithoutRef<"pre">) => (
    <pre className="bg-black/30 text-gray-100 p-2 rounded-lg overflow-x-auto text-xs my-1.5" {...props} />
  ),
  h1: (props: ComponentPropsWithoutRef<"h1">) => (
    <h1 className="text-base font-bold my-1.5 first:mt-0" {...props} />
  ),
  h2: (props: ComponentPropsWithoutRef<"h2">) => (
    <h2 className="text-sm font-bold my-1.5 first:mt-0" {...props} />
  ),
  h3: (props: ComponentPropsWithoutRef<"h3">) => (
    <h3 className="text-sm font-semibold my-1.5 first:mt-0" {...props} />
  ),
  h4: (props: ComponentPropsWithoutRef<"h4">) => (
    <h4 className="text-sm font-semibold my-1.5 first:mt-0" {...props} />
  ),
  blockquote: (props: ComponentPropsWithoutRef<"blockquote">) => (
    <blockquote className="border-s-2 border-gray-500 ps-3 my-1.5 opacity-90 italic" {...props} />
  ),
  hr: () => <hr className="border-gray-600/60 my-2" />,
  table: (props: ComponentPropsWithoutRef<"table">) => (
    <div className="overflow-x-auto my-1.5">
      <table className="w-full border border-gray-600/60 rounded-lg overflow-hidden" {...props} />
    </div>
  ),
  th: (props: ComponentPropsWithoutRef<"th">) => (
    <th className="text-start p-1.5 border-b border-gray-600/60 font-semibold" {...props} />
  ),
  td: (props: ComponentPropsWithoutRef<"td">) => (
    <td className="p-1.5 border-b border-gray-600/40 align-top" {...props} />
  ),
};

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
}: {
  onBack: () => void;
  identity: UserIdentity | null;
  /** 570b: Aus der Anliegen-Übersicht angetipptes Anliegen. Ohne Angabe (aus dem
   *  Menü) wird das jüngste Anliegen fortgeführt — wie bisher der Einzel-Verlauf. */
  initialIssueNumber?: number | null;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
}) {
  const { t } = useTranslation();

  const [supportInput, setSupportInput] = useState("");
  // 565f/619: Schalter „Technische Infos beilegen". Seine Wahl bleibt erhalten — einmal
  // an, bleibt an, bis der Nutzer ihn wieder ausschaltet (619; Default AUS).
  const [supportAttachTechInfo, setSupportAttachTechInfoState] = useState<boolean>(
    () => localStorage.getItem(SUPPORT_ATTACH_TECHINFO_KEY) === "1",
  );
  const setSupportAttachTechInfo = useCallback((on: boolean) => {
    try {
      localStorage.setItem(SUPPORT_ATTACH_TECHINFO_KEY, on ? "1" : "0");
    } catch {
      /* Speicher gesperrt — Schalter ist best-effort. */
    }
    setSupportAttachTechInfoState(on);
  }, []);
  // 637c: „Diagnose mitsenden"-Schalter — seine Wahl bleibt erhalten (einmal an,
  // bleibt an; Default AUS). Er schaltet NUR das Beilegen, nicht die Aufzeichnung.
  const [supportAttachDiag, setSupportAttachDiagState] = useState<boolean>(
    () => localStorage.getItem(SUPPORT_ATTACH_DIAG_KEY) === "1",
  );
  const setSupportAttachDiag = useCallback((on: boolean) => {
    try {
      localStorage.setItem(SUPPORT_ATTACH_DIAG_KEY, on ? "1" : "0");
    } catch {
      /* Speicher gesperrt — Schalter ist best-effort. */
    }
    setSupportAttachDiagState(on);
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
    | { kind: "success"; text: string }
    | null
  >(null);
  const supportFileInputRef = useRef<HTMLInputElement>(null);

  const [supportTicket, setSupportTicket] = useState<SupportTicket | null>(() =>
    initialIssueNumber ? getSupportTicket(initialIssueNumber) : latestSupportTicket(),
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
    localStorage.setItem(SUPPORT_HINT_DISMISSED_KEY, "1");
    setSupportHintDismissed(true);
  };

  const handlePickSupportFiles = (e: React.ChangeEvent<HTMLInputElement>) => {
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
    setSupportPendingFiles((prev) => [...prev, ...valid].slice(0, SUPPORT_MAX_FILES));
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
  const attachmentPreview = useMemo(() => {
    void diagTick; // Abhängigkeit: Neu-Bauen nach dem Senden
    const parts: string[] = [];
    if (supportAttachDiag) {
      const diag = buildSupportDiagnostics(probeTitle);
      if (diag.text) parts.push(diag.text);
    }
    if (supportAttachTechInfo) parts.push(buildTechInfoBlock());
    return parts.join("\n\n");
  }, [supportAttachTechInfo, supportAttachDiag, probeTitle, diagTick]);

  // Anzahl beigelegter Quellen für die Kurz-Zusammenfassung in der Kopfzeile
  // (Technische Infos + Diagnose-Mitsenden als je EINE Quelle).
  const attachCount = useMemo(() => {
    let n = supportAttachTechInfo ? 1 : 0;
    if (supportAttachDiag) n += 1;
    return n;
  }, [supportAttachTechInfo, supportAttachDiag]);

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
    const diag = supportAttachDiag ? buildSupportDiagnostics(probeTitle) : { text: null, watermarks: [] };
    let text = trimmed || "(nur Screenshot)";
    if (diag.text) text = `${text}\n\n${diag.text}`;
    if (techBlock) text = `${text}\n\n${techBlock}`;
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
    const onSent = (issueNumber: number, replyToken: string | null) => {
      setSupportInput("");
      setSupportPendingFiles([]);
      const shotNote = filesSnapshot.length
        ? `${trimmed ? "\n" : ""}📎 ${t("spaces.officialSupportScreenshotCount", { count: filesSnapshot.length })}`
        : "";
      const attachNote =
        diag.text || techBlock
          ? `${trimmed || filesSnapshot.length ? "\n" : ""}🔧 ${t("spaces.officialSupportAttachedNote")}`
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
          if (activeTicket) onSent(activeTicket.issueNumber, null);
          else if (Number.isInteger(data.issue_number) && data.issue_number > 0)
            onSent(data.issue_number, typeof data.reply_token === "string" ? data.reply_token : null);
          else setSupportResult({ kind: "error", text: t("spaces.officialSupportErrSend") });
        } else if (res.status === 429) {
          setSupportResult({ kind: "error", text: t("spaces.officialSupportErrRate") });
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

      const attachmentLines: string[] = [];
      for (const f of filesSnapshot) {
        // 651a: fehlt der MIME (Android content://), aus der Endung ableiten.
        const ct = f.type || (isVideoFile(f) ? "video/mp4" : "image/png");
        const upRes = await fetch(
          `/support/attachment?issue_number=${issueNumber}&token=${encodeURIComponent(uploadToken)}`,
          { method: "POST", headers: { "Content-Type": ct, "x-filename": encodeURIComponent(f.name) }, body: f },
        );
        if (!upRes.ok) {
          setSupportResult({
            kind: "error",
            text:
              upRes.status === 413
                ? t("spaces.officialSupportErrTooLargeOne")
                : t("spaces.officialSupportErrScreenshot"),
          });
          setSupportSending(false);
          return;
        }
        const upData = await upRes.json();
        if (typeof upData.markdown === "string") attachmentLines.push(upData.markdown);
      }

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
      if (!finRes.ok) {
        setSupportResult({ kind: "error", text: t("spaces.officialSupportErrSend") });
        setSupportSending(false);
        return;
      }
      onSent(issueNumber, uploadToken);
    } catch {
      setSupportResult({ kind: "error", text: t("spaces.officialSupportErrNetwork") });
    }
    setSupportSending(false);
  };

  // 566b: Team-Antworten abrufen, solange ein Ticket aktiv ist. Schmaler Server-Check
  // /support/replies gibt NUR die Antworten genau dieses Tickets zurück und prüft das
  // Token. Gentle Poll alle 25 s, solange der Support-Chat offen ist.
  useEffect(() => {
    const ticket = supportTicket;
    if (!ticket || !ticket.token || ticket.state === "closed") return;
    let cancelled = false;
    const poll = async () => {
      try {
        const res = await fetch(
          `/support/replies?issue_number=${ticket.issueNumber}&token=${encodeURIComponent(ticket.token)}`,
        );
        if (!res.ok || cancelled) return;
        const data = await res.json();
        if (cancelled || !data?.ok) return;
        const replies: Array<{ id: number; body: string; created_at: string }> = Array.isArray(data.replies)
          ? data.replies
          : [];
        const nextState: "open" | "closed" = data.state === "closed" ? "closed" : "open";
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
          if (newTeam.length === 0 && nextState === prev.state) return prev;
          const maxId = replies.reduce((m, r) => Math.max(m, r.id || 0), prev.lastTeamId);
          const newestTeamTs = newTeam.reduce((ts, m) => (m.ts > ts ? m.ts : ts), prev.updatedAt);
          const merged: SupportTicket = {
            ...prev,
            state: nextState,
            lastTeamId: maxId,
            messages: [...prev.messages, ...newTeam],
            updatedAt: newTeam.length ? newestTeamTs : prev.updatedAt,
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
        /* Netz-Aussetzer ignorieren, nächster Poll versucht es erneut */
      }
    };
    poll();
    const iv = setInterval(poll, 25000);
    return () => {
      cancelled = true;
      clearInterval(iv);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supportTicket?.issueNumber, supportTicket?.token, supportTicket?.state]);

  return (
    <div className="flex flex-col h-full w-full bg-gray-900 text-white font-sans">
      <AppHeader
        title={t("help.supportChat")}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />

      <div className="flex-1 overflow-y-auto px-4 py-4">
        <div className="space-y-4 max-w-lg mx-auto">
          {/* Öffentlichkeits-Hinweis */}
          {!supportHintDismissed && (
            <div className="bg-amber-500/10 border border-amber-500/30 rounded-xl px-3 py-2 flex items-start gap-2">
              <Info size={14} className="text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
              <div className="flex-1 text-[11px] text-amber-200/90 leading-relaxed">
                {t("spaces.officialSupportPublicWarn")}
              </div>
              <button
                onClick={dismissSupportHint}
                className="text-amber-300/70 hover:text-amber-200 shrink-0 focus-visible:ring-2 focus-visible:ring-amber-400 rounded"
                aria-label={t("spaces.officialSupportDismissHint")}
              >
                <X size={14} aria-hidden="true" />
              </button>
            </div>
          )}

          {/* Einleitung */}
          <div className="text-center py-2">
            <div className="w-14 h-14 rounded-full bg-blue-600/20 flex items-center justify-center mx-auto mb-3">
              <MessageCircle size={24} className="text-blue-400" aria-hidden="true" />
            </div>
            <h3 className="text-sm font-bold mb-1">{t("spaces.officialSupportHeading")}</h3>
            <p className="text-xs text-gray-500 leading-relaxed max-w-xs mx-auto">
              {t("spaces.officialSupportIntro")}
            </p>
          </div>

          {/* 566b: Gesprächsverlauf — eigene Nachrichten und Team-Antworten als
              Sprechblasen, nach Zeit sortiert. */}
          {supportTicket && supportTicket.messages.length > 0 && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-gray-500">
                  {t("spaces.officialSupportTicketLabel", { number: supportTicket.issueNumber })}
                </span>
                <button
                  onClick={startNewTicket}
                  className="text-[11px] text-blue-400 hover:text-blue-300 underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded px-1 min-h-[44px]"
                >
                  {t("spaces.officialSupportNewTicket")}
                </button>
              </div>
              <ul className="space-y-2" aria-label={t("spaces.officialSupportConversationLabel")}>
                {[...supportTicket.messages]
                  .sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0))
                  .map((m) => (
                    <li key={m.id} className={`flex ${m.from === "me" ? "justify-end" : "justify-start"}`}>
                      <div
                        className={`max-w-[85%] rounded-2xl px-3 py-2 text-sm leading-relaxed break-words ${
                          m.from === "me"
                            ? "bg-blue-600 text-white rounded-br-sm whitespace-pre-wrap"
                            : "bg-gray-800 border border-gray-700/50 text-gray-100 rounded-bl-sm"
                        }`}
                      >
                        {m.from === "team" ? (
                          <>
                            <div className="text-[10px] font-semibold text-blue-200 mb-0.5">
                              {t("spaces.officialSupportTeamLabel")}
                            </div>
                            {/* 657a: Team-Antworten als Markdown gerendert (fett, Listen,
                                Code, Links) statt roher Zeichen. */}
                            <ReactMarkdown remarkPlugins={[remarkGfm]} components={supportMarkdownComponents}>
                              {m.text}
                            </ReactMarkdown>
                          </>
                        ) : (
                          m.text
                        )}
                        {/* 657b: Zeitstempel wie im Messenger — Uhrzeit, plus Datum wenn
                            nicht von heute. `title`/`aria-label` tragen den vollen Zeitpunkt
                            für Screenreader. */}
                        {(() => {
                          const stamp = formatSupportTimestamp(m.ts);
                          if (!stamp.short) return null;
                          return (
                            <div
                              className={`text-[10px] mt-1 text-end ${
                                m.from === "me" ? "text-blue-100/70" : "text-gray-400"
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
                <p className="text-[11px] text-gray-500 text-center">{t("spaces.officialSupportWaiting")}</p>
              )}
            </div>
          )}

          {/* 618: Abgeschlossenes Anliegen NICHT mehr hart sperren. Es ist „dasselbe"
              Anliegen — der Nutzer kann es jederzeit wieder aufnehmen, indem er erneut
              schreibt (der Server öffnet das Issue dann wieder). Hinweis bleibt, die
              Eingabe darunter bleibt sichtbar. Ein frisches Anliegen geht weiter über
              „Neues Anliegen" oben im Verlauf. */}
          {supportTicket && supportTicket.state === "closed" && (
            <div className="bg-amber-500/10 border border-amber-500/30 rounded-xl px-3 py-2 flex items-start gap-2">
              <Info size={14} className="text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
              <p className="flex-1 text-[11px] text-amber-200/90 leading-relaxed">
                {t("spaces.officialSupportReopenHint")}
              </p>
            </div>
          )}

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
                      className="h-14 w-14 object-cover rounded-lg border border-gray-700 bg-black"
                      onLoadedMetadata={(e) => URL.revokeObjectURL((e.target as HTMLVideoElement).src)}
                    />
                  ) : (
                    <img
                      src={URL.createObjectURL(f)}
                      alt={f.name}
                      className="h-14 w-14 object-cover rounded-lg border border-gray-700"
                      onLoad={(e) => URL.revokeObjectURL((e.target as HTMLImageElement).src)}
                    />
                  )}
                  <button
                    onClick={() => removeSupportPendingFile(i)}
                    className="absolute -top-1.5 -end-1.5 w-11 h-11 -m-3 flex items-center justify-center focus-visible:ring-2 focus-visible:ring-red-400 rounded-full"
                    aria-label={t("spaces.officialSupportRemoveScreenshot", { name: f.name })}
                  >
                    <span className="w-5 h-5 bg-gray-700 hover:bg-red-600 rounded-full flex items-center justify-center text-white">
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
          <div className="bg-gray-800/40 border border-gray-700/50 rounded-xl">
            <button
              type="button"
              onClick={() => setAttachOpen((o) => !o)}
              aria-expanded={attachOpen}
              className="w-full flex items-center justify-between gap-3 px-3 py-2.5 min-h-[44px] text-start focus-visible:ring-2 focus-visible:ring-blue-500 rounded-xl"
            >
              <div className="flex-1">
                <div className="text-sm text-white font-medium">{t("spaces.officialSupportAttachSection")}</div>
                <div className="text-[11px] text-gray-400 mt-0.5">
                  {attachCount > 0
                    ? t("spaces.officialSupportAttachSummary", { count: attachCount })
                    : t("spaces.officialSupportAttachSummaryNone")}
                </div>
              </div>
              {attachOpen ? (
                <ChevronUp size={18} className="text-gray-400 shrink-0" aria-hidden="true" />
              ) : (
                <ChevronDown size={18} className="text-gray-400 shrink-0" aria-hidden="true" />
              )}
            </button>

            {attachOpen && (
              <div className="px-3 pb-3 space-y-3 border-t border-gray-700/50 pt-3">
                {/* Technische Infos — Schalter bleibt dauerhaft, darunter die sichtbare
                    Liste dessen, was mitgeht (keine Nutzer-/Geräte-Kennung, keine IP). */}
                <div>
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex-1">
                      <div className="text-sm text-white font-medium">
                        {t("spaces.officialSupportTechInfoToggle")}
                      </div>
                      <div className="text-[11px] text-gray-400 leading-relaxed mt-0.5">
                        {t("spaces.officialSupportTechInfoDesc")}
                      </div>
                    </div>
                    <Toggle
                      checked={supportAttachTechInfo}
                      onChange={setSupportAttachTechInfo}
                      aria-label={t("spaces.officialSupportTechInfoToggle")}
                    />
                  </div>
                  <ul className="mt-2 pt-2 border-t border-gray-700/50 space-y-1 text-[11px]">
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
                      return rows.map(([label, value]) => (
                        <li key={label} className="flex justify-between gap-3">
                          <span className="text-gray-400">{label}</span>
                          <span className="text-gray-200 text-end break-all">{value}</span>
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
                      <div className="text-sm text-white font-medium">
                        {t("spaces.officialSupportDiagSendToggle")}
                      </div>
                      <div className="text-[11px] text-gray-400 leading-relaxed mt-0.5">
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
                    <div className="text-[11px] text-gray-400 mt-2 pt-2 border-t border-gray-700/50">
                      {diagSummary.on > 0
                        ? t("spaces.officialSupportDiagSendCount", {
                            on: diagSummary.on,
                            total: diagSummary.total,
                          })
                        : t("spaces.officialSupportDiagSendNone")}
                    </div>
                  )}
                </div>

                {/* Vorschau: der fertige, kennungs-freie Text, der beim Senden mitgeht. */}
                <div className="pt-1">
                  <div className="text-[11px] text-gray-400 mb-1">
                    {t("spaces.officialSupportAttachPreviewLabel")}
                  </div>
                  {attachmentPreview ? (
                    <textarea
                      readOnly
                      value={attachmentPreview}
                      rows={8}
                      aria-label={t("spaces.officialSupportAttachPreviewLabel")}
                      className="w-full bg-gray-900/60 border border-gray-700/50 rounded-lg p-2 font-mono text-[10px] leading-snug text-gray-200 whitespace-pre overflow-auto focus-visible:ring-2 focus-visible:ring-blue-500"
                    />
                  ) : (
                    <p className="text-[11px] text-gray-500">{t("spaces.officialSupportAttachPreviewEmpty")}</p>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* 618: Eingabe immer sichtbar — auch bei abgeschlossenem Anliegen, damit
              es sich durch erneutes Schreiben wieder aufnehmen lässt. */}
          {(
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
              <label htmlFor="support-message-input" className="sr-only">
                {t("spaces.officialSupportHeading")}
              </label>
              <textarea
                id="support-message-input"
                value={supportInput}
                onChange={(e) => {
                  setSupportInput(e.target.value);
                  if (supportResult) setSupportResult(null);
                }}
                placeholder={
                  supportTicket ? t("spaces.officialSupportReplyPlaceholder") : t("spaces.officialSupportPlaceholder")
                }
                disabled={supportSending}
                rows={5}
                className="w-full bg-gray-800/50 border border-gray-700/50 rounded-xl px-4 py-2.5 text-sm text-white placeholder-gray-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 transition-all resize-y"
              />
              <div className="flex items-center gap-2 mt-2">
                <button
                  onClick={() => supportFileInputRef.current?.click()}
                  disabled={supportSending || supportPendingFiles.length >= SUPPORT_MAX_FILES}
                  className="min-w-[44px] min-h-[44px] flex items-center justify-center bg-gray-800/50 hover:bg-gray-700 disabled:opacity-40 rounded-xl text-gray-300 transition-all focus-visible:ring-2 focus-visible:ring-blue-500"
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

          {/* Fehler */}
          {supportResult?.kind === "error" && (
            <div
              role="alert"
              className="bg-red-500/10 border border-red-500/30 rounded-xl px-3 py-2.5 text-xs text-red-200/90 leading-relaxed"
            >
              {supportResult.text}
            </div>
          )}

          {/* 569b: Bestätigung nach „gesendet und gelöscht" */}
          {supportResult?.kind === "success" && (
            <div
              role="status"
              className="bg-green-500/10 border border-green-500/30 rounded-xl px-3 py-2.5 text-xs text-green-200/90 leading-relaxed"
            >
              {supportResult.text}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
