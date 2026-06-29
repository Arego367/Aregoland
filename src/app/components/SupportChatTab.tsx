import { useState, useRef, useCallback, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { MessageCircle, Info, X, Paperclip, Stethoscope, Send } from "lucide-react";
import i18n from "@/i18n/i18n";
import AppHeader from "./AppHeader";
import Button from "./Button";
import Toggle from "./Toggle";
import type { UserIdentity } from "@/app/auth/identity";
import {
  buildSupportDiagnostics,
  SUPPORT_DIAG_MARKER,
  buildTechInfoBlock,
  TECH_INFO_MARKER,
  getTechInfo,
  clearAllDiagnostics,
  type ProbeId,
} from "@/app/lib/diagnostics";
import {
  type SupportMsg,
  type SupportTicket,
  getSupportTicket,
  latestSupportTicket,
  upsertSupportTicket,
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
// 524ci: Grenzen hoch — genug Platz fuer 10-20 Fotos eines Fehlers, aber gedeckelt,
// damit der Server-Kanal (geht bewusst ueber den Server als Forgejo-Meldung) nicht
// zugemuellt wird. Muss mit /support in signaling-server/server.js zusammenpassen.
const SUPPORT_MAX_FILES = 20;
const SUPPORT_MAX_FILE_BYTES = 20 * 1024 * 1024;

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

const fileToSupportBase64 = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result as string;
      const idx = result.indexOf(",");
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(new Error("file_read_failed"));
    reader.readAsDataURL(file);
  });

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
  // 565f: separater, standardmäßig AUSgeschalteter Schalter „Technische Infos
  // beilegen". Bewusste Geste pro Meldung — nicht persistiert, startet jedes Mal aus.
  const [supportAttachTechInfo, setSupportAttachTechInfo] = useState(false);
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

  const dismissSupportHint = () => {
    localStorage.setItem(SUPPORT_HINT_DISMISSED_KEY, "1");
    setSupportHintDismissed(true);
  };

  const handlePickSupportFiles = (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files ?? []);
    e.target.value = ""; // zuerst zuruecksetzen: erlaubt erneute Auswahl derselben Datei
    if (!picked.length) return;
    // accept="image/*" filtert bereits im Picker. Den MIME-Typ NICHT erneut hart
    // pruefen: der Android-System-Foto-Picker liefert content://-URIs, deren MIME
    // der WebView teils nicht aufloest (File.type === ""). Ein startsWith('image/')
    // verwirft solche Bilder still — der Screenshot landet nie im Feld. Sende-Pfad
    // und Server defaulten ohnehin auf image/png, also hier nur nach Groesse filtern.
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

  // 565b: alle EINGESCHALTETEN Diagnosen mit einem Tipp an die Nachricht anhängen.
  // Bewusste Geste: der Block landet sichtbar im Eingabefeld, der Nutzer liest ihn
  // und sendet selbst (kein Auto-Senden). Der Block ist von Kennungen befreit
  // (buildSupportDiagnostics → redactDiagnosticsForPublic), weil das Issue öffentlich
  // ist. Ist keine Diagnose eingeschaltet, gibt es nichts anzuhängen → Hinweis.
  const handleAttachDiagnostics = useCallback(() => {
    const diag = buildSupportDiagnostics((id: ProbeId) => t(`settings.diagnostics.${id}.title`));
    // 565f: technische Infos nur mit, wenn der Schalter bewusst an ist (kein Auto).
    const tech = supportAttachTechInfo ? buildTechInfoBlock() : null;
    if (!diag && !tech) {
      setSupportResult({ kind: "error", text: t("spaces.officialSupportAttachNone") });
      return;
    }
    setSupportInput((prev) => {
      let next = prev;
      if (diag && !next.includes(SUPPORT_DIAG_MARKER)) {
        next = `${next}${next.trim() ? "\n\n" : ""}${diag}`;
      }
      if (tech && !next.includes(TECH_INFO_MARKER)) {
        next = `${next}${next.trim() ? "\n\n" : ""}${tech}`;
      }
      return next;
    });
    setSupportResult(null);
  }, [t, supportAttachTechInfo]);

  const handleSendSupport = async () => {
    const trimmed = supportInput.trim();
    if ((!trimmed && supportPendingFiles.length === 0) || !identity || supportSending) return;
    setSupportSending(true);
    setSupportResult(null);
    const text = trimmed || "(nur Screenshot)";
    const filesSnapshot = supportPendingFiles;
    // 569b: Wurde der Diagnose-Anhang (565b) mitgeschickt? Dann nach BESTÄTIGTEM
    // Versand alle Sonden-Mitschriebe auf einen Schlag löschen (Datensparsamkeit).
    // Marker statt eigenes Flag, damit es auch greift, wenn der Block beim Tippen
    // wieder bearbeitet wurde — entscheidend ist, was wirklich gesendet wird.
    const sentDiagnostics = text.includes(SUPPORT_DIAG_MARKER);
    // Eingabe NICHT vorab leeren: bei Lese-/Sende-Fehler (429, Netz, Screenshot)
    // bleibt der getippte Text erhalten, sonst muss das Kind alles neu schreiben.
    // Geleert wird erst nach bestätigtem Versand (res.ok).

    let screenshots: Array<{ filename: string; contentType: string; dataBase64: string }> = [];
    try {
      screenshots = await Promise.all(
        filesSnapshot.map(async (f) => ({
          filename: f.name,
          contentType: f.type || "image/png",
          dataBase64: await fileToSupportBase64(f),
        })),
      );
    } catch {
      setSupportResult({ kind: "error", text: t("spaces.officialSupportErrScreenshot") });
      setSupportSending(false);
      return;
    }

    try {
      const platform = detectSupportPlatform();
      const locale = i18n.language || "de";
      const isMobile = platform.startsWith("Mobile");
      // 565f: App-Version und Plattform gehen NICHT mehr automatisch mit (Aras).
      // Wer sie beilegen will, schaltet den Schalter „Technische Infos beilegen" an
      // und hängt den sichtbaren Block über den Diagnose-Knopf bewusst an. `locale`
      // (Sprache) bleibt der schlanke anonyme Footer; das mobile/desktop-Label dient
      // nur der internen Triage und steht nicht im Meldungstext.
      // 566b: Die Nachricht als Kommentar an dasselbe Ticket hängen (echtes Gespräch).
      // 618: Ein bestehendes Anliegen ist IMMER „dasselbe" — auch ein bereits
      // abgeschlossenes. Schreibt der Nutzer erneut, hängt die Nachricht an genau
      // dieses Anliegen an (Reaktivierung); der Server nimmt ein geschlossenes Issue
      // dabei wieder auf. Nur ohne bestehendes Anliegen legt der Server ein neues an.
      const activeTicket = supportTicket && supportTicket.issueNumber > 0 ? supportTicket : null;
      const res = await fetch("/support", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: text,
          device_id: identity.deviceId,
          locale,
          labels: ["triage", "support", isMobile ? "mobile" : "desktop"],
          screenshots,
          ...(activeTicket ? { issue_number: activeTicket.issueNumber } : {}),
        }),
      });
      if (res.ok) {
        const data = await res.json();
        // Erst jetzt — nach bestätigtem Versand — Eingabe und Anhänge leeren.
        setSupportInput("");
        setSupportPendingFiles([]);
        // Lokal anzeigbarer Text (ohne Server-Footer): getippter Text + ggf. Hinweis
        // auf angehängte Screenshots.
        const shotNote = filesSnapshot.length
          ? `${trimmed ? "\n" : ""}📎 ${t("spaces.officialSupportScreenshotCount", { count: filesSnapshot.length })}`
          : "";
        const meMsg: SupportMsg = {
          id: `me-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          from: "me",
          text: `${trimmed}${shotNote}`.trim() || "📎",
          ts: new Date().toISOString(),
        };
        let persisted = false;
        if (activeTicket) {
          // 618: Beim Wieder-Aufnehmen lokal auf „offen" zurücksetzen — damit der
          // Abschluss-Hinweis verschwindet und der Antwort-Poll wieder anläuft. Der
          // Server hat das geschlossene Issue beim Kommentar bereits wieder geöffnet.
          persistSupportTicket({
            ...activeTicket,
            state: "open",
            messages: [...activeTicket.messages, meMsg],
            updatedAt: meMsg.ts,
          });
          persisted = true;
        } else if (Number.isInteger(data.issue_number) && data.issue_number > 0) {
          persistSupportTicket({
            issueNumber: data.issue_number,
            token: typeof data.reply_token === "string" ? data.reply_token : "",
            state: "open",
            messages: [meMsg],
            lastTeamId: 0,
            updatedAt: meMsg.ts,
          });
          persisted = true;
        } else {
          // Server-Antwort ohne brauchbare Ticket-Nummer: Nachricht ist raus, aber
          // wir können kein Ticket zum Antworten-Abrufen anlegen → Hinweis.
          setSupportResult({ kind: "error", text: t("spaces.officialSupportErrSend") });
        }
        // 569b: Erst NACH bestätigtem, sauberem Versand (Ticket steht) die Mitschriebe
        // löschen und kurz bestätigen. Beim Ticket-losen Fehlerzweig oben bleibt alles
        // erhalten, damit der Nutzer erneut senden kann.
        if (persisted && sentDiagnostics) {
          clearAllDiagnostics();
          setSupportResult({ kind: "success", text: t("spaces.officialSupportDiagCleared") });
        }
      } else if (res.status === 429) {
        setSupportResult({ kind: "error", text: t("spaces.officialSupportErrRate") });
      } else {
        setSupportResult({ kind: "error", text: t("spaces.officialSupportErrSend") });
      }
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
                        className={`max-w-[85%] rounded-2xl px-3 py-2 text-sm leading-relaxed whitespace-pre-wrap break-words ${
                          m.from === "me"
                            ? "bg-blue-600 text-white rounded-br-sm"
                            : "bg-gray-800 border border-gray-700/50 text-gray-100 rounded-bl-sm"
                        }`}
                      >
                        {m.from === "team" && (
                          <div className="text-[10px] font-semibold text-blue-200 mb-0.5">
                            {t("spaces.officialSupportTeamLabel")}
                          </div>
                        )}
                        {m.text}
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

          {/* Datei-Vorschau */}
          {supportPendingFiles.length > 0 && (
            <div className="flex gap-2 overflow-x-auto pb-1">
              {supportPendingFiles.map((f, i) => (
                <div key={`${f.name}-${i}`} className="relative shrink-0">
                  <img
                    src={URL.createObjectURL(f)}
                    alt={f.name}
                    className="h-14 w-14 object-cover rounded-lg border border-gray-700"
                    onLoad={(e) => URL.revokeObjectURL((e.target as HTMLImageElement).src)}
                  />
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

          {/* 565f: „Technische Infos beilegen" — eigener, transparenter Schalter,
              standardmäßig AUS. Darunter die sichtbare Liste dessen, was beim
              Diagnose-Anhängen mitgeht. Klar abgegrenzt vom Diagnose-Mitschrieb;
              keine Nutzer-/Geräte-Kennung, keine IP. */}
          <div className="bg-gray-800/40 border border-gray-700/50 rounded-xl px-3 py-2.5">
            <div className="flex items-center justify-between gap-3">
              <div className="flex-1">
                <div className="text-sm text-white font-medium">{t("spaces.officialSupportTechInfoToggle")}</div>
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
                return rows.map(([label, value]) => (
                  <li key={label} className="flex justify-between gap-3">
                    <span className="text-gray-400">{label}</span>
                    <span className="text-gray-200 text-end break-all">{value}</span>
                  </li>
                ));
              })()}
            </ul>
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
                accept="image/*"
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
                {/* 565b: eingeschaltete Diagnosen mit einem Tipp anhängen (sichtbar im Feld, Nutzer sendet selbst). */}
                <button
                  onClick={handleAttachDiagnostics}
                  disabled={supportSending}
                  className="min-w-[44px] min-h-[44px] flex items-center justify-center bg-gray-800/50 hover:bg-gray-700 disabled:opacity-40 rounded-xl text-gray-300 transition-all focus-visible:ring-2 focus-visible:ring-blue-500"
                  aria-label={t("spaces.officialSupportAttachDiag")}
                  title={t("spaces.officialSupportAttachDiagTitle")}
                >
                  <Stethoscope size={18} aria-hidden="true" />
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
