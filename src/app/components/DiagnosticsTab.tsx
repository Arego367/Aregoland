import { useState, useMemo, useCallback } from "react";
import { useTranslation } from "@/i18n/react";
import { Wifi, Send, BellRing, Smartphone, CalendarDays, Users, Info, MessageSquare, Cloud, Globe, Server, Camera, SlidersHorizontal, UploadCloud, TriangleAlert, SendHorizontal, Gauge } from "lucide-react";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "./AppHeader";
import NoticeBox from "./NoticeBox";
import Button from "./Button";
import InlineError from "./InlineError";
import SettingsCard from "./SettingsCard";
import SectionTile from "./SectionTile";
import SettingRow from "./SettingRow";
import CallDiagnosticsSection from "./settings/CallDiagnosticsSection";
import ProbeSection from "./settings/ProbeSection";
import { snapshotPushState, diagnosticsEnabledSummary, setAllDiagnosticsEnabled } from "@/app/lib/diagnostics";
import { DEVELOPMENT_PHASE } from "@/app/lib/development-phase";
import { isDiagnosticsAutoSendOn, setDiagnosticsAutoSend, lastDiagnosticsAutoSend, sendDiagnosticsNow, type SendNowOutcome } from "@/app/lib/diagnostics-auto-send";
import { formatDateTime } from "@/app/lib/clock-format";

/**
 * 564b — Diagnose-Bereich beim Support (Hilfe → Diagnose). Bündelt alle geräte-
 * lokalen Diagnose-Sonden an EINER Stelle: die Anruf-Diagnose (558/564a) als
 * Grundlage plus die Fehler-Welle (Verbindung, Push-Zustellung, Geräte-Abgleich).
 * 1825 — dazu die Zustellung: was eine Sendung an einen anderen Menschen wirklich
 * getan hat, gemessen an der Zustell-Tür (`delivery-diag.ts`, Card 0.68).
 *
 * 571 — „Diagnose andersrum": darunter die TRANSPARENZ-Sonden (Chat-Versand,
 * Wolke-Sicherung, Welt/Entdecken, Server-/Netz-Anfragen, Sensor-Zugriffe). Gleiche
 * Mechanik, andere Frage: nicht „warum klemmt es", sondern „zeig mir, was die App
 * tut und sendet" — der Beleg für „Server speichert nichts / alles P2P".
 *
 * Jede Sonde folgt streng demselben Modell (Deckblatt 564): lokal, standardmäßig
 * AUS, manuelles Teilen, kein Inhalt, kein Auto-Upload, keine Schnappschüsse. 569a:
 * Kein Verwalter-Zwang mehr — auch Kind-Konten schalten die Diagnose selbst; sie
 * enthält keinerlei Info über das Kind, nur technische Geräte-/Verbindungs-Schritte.
 *
 * 2166 — ENTWICKLUNGSPHASE: solange `DEVELOPMENT_PHASE` steht, sind alle Sonden
 * an, wo niemand gewählt hat, und ganz oben steht „Automatisch senden" (einmal am
 * Tag an die Entwickler, diagnostics-auto-send.ts) mit dem ehrlichen Hinweis
 * direkt darunter — jeder Tester sieht ihn, bevor er eine Sonde öffnet. Nach der
 * Phase verschwinden Schalter und Hinweis (Card 2.3.6).
 *
 * 3329af — „Jetzt senden" (Aras 3329ae): ein Knopf, der alles Mitgeschriebene
 * sofort an die Entwickler schickt, als Text mit der AL-ID. In jeder Phase —
 * es ist die eigene Geste des Menschen wie „Teilen". Das automatische Senden
 * bleibt einmal am Tag (Aras 3329aj).
 *
 * Struktur A: eine Kartenliste aus CollapsibleSection(variant="card"); je Sonde
 * eine Karte, immer nur eine offen (gemeinsamer Akkordeon-Zustand).
 */
export default function DiagnosticsTab({
  onBack,
  onOpenProfile,
  onOpenQRCode,
  onOpenSettings,
  onOpenHelp,
}: {
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState<string | null>(null);
  const toggle = (key: string) => setOpen((cur) => (cur === key ? null : key));

  // 637 — Master-Schalter: spiegelt den Sammel-Zustand aller Diagnose-Kategorien
  // (Sonden + Anruf) und schaltet sie auf einen Schlag. `syncTick` wird bei jeder
  // Änderung (Master ODER Einzel-Schalter) erhöht; die Einzel-Karten lesen daraufhin
  // ihren Speicher-Stand neu, die Zusammenfassung wird neu berechnet.
  const [syncTick, setSyncTick] = useState(0);
  const bump = useCallback(() => setSyncTick((n) => n + 1), []);
  // syncTick ist die Neuberechnungs-Marke: diagnosticsEnabledSummary liest den
  // Speicher, hat aber selbst kein Argument — daher explizit als Dep gehalten.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const summary = useMemo(() => diagnosticsEnabledSummary(), [syncTick]);
  const allOn = summary.on === summary.total;
  const someOn = summary.on > 0;
  const masterDesc = allOn
    ? t("settings.diagnostics.master.allOn")
    : someOn
      ? t("settings.diagnostics.master.partial", { on: summary.on, total: summary.total })
      : t("settings.diagnostics.master.allOff");
  // 2166 — „Automatisch senden", nur in der Entwicklungsphase.
  const [autoSend, setAutoSend] = useState(() => isDiagnosticsAutoSendOn());
  const lastSent = DEVELOPMENT_PHASE ? lastDiagnosticsAutoSend() : null;
  const autoSendDesc = autoSend
    ? lastSent
      ? t("settings.diagnostics.autoSend.onDailyLast", { when: formatDateTime(lastSent, { dateStyle: "medium", timeStyle: "short" }) })
      : t("settings.diagnostics.autoSend.onDaily")
    : t("settings.diagnostics.autoSend.off");
  const handleAutoSend = useCallback(() => {
    setDiagnosticsAutoSend(!autoSend);
    setAutoSend(!autoSend);
  }, [autoSend]);

  // 3329af — „Jetzt senden": one send at a time; the answer stands below the button.
  const [sendState, setSendState] = useState<"idle" | "sending" | SendNowOutcome>("idle");
  const handleSendNow = useCallback(() => {
    setSendState("sending");
    void sendDiagnosticsNow()
      .then((outcome) => setSendState(outcome))
      .catch(() => setSendState("failed"));
  }, []);
  const sendError = sendState === "nothing" ? t("settings.diagnostics.sendNow.nothing")
    : sendState === "no-session" ? t("settings.diagnostics.sendNow.noSession")
      : sendState === "too-often" ? t("settings.diagnostics.sendNow.tooOften")
        : sendState === "failed" ? t("settings.diagnostics.sendNow.failed")
          : null;

  const handleMaster = useCallback(() => {
    setAllDiagnosticsEnabled(summary.on < summary.total);
    bump();
  }, [summary, bump]);

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
      <AppHeader
        title={t("help.diagnostics")}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />

      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} ${SCREEN_BODY_TOP} pb-20`}>
        <div className="space-y-3 max-w-lg mx-auto">
          <p className="text-sm text-fg-muted">{t("settings.diagnostics.intro")}</p>

          <NoticeBox tone="info" icon={<Info size={16} aria-hidden="true" />}>
            {t(DEVELOPMENT_PHASE ? "settings.diagnostics.areaHintDevPhaseDaily" : "settings.diagnostics.areaHint")}
          </NoticeBox>

          {/* 2166 — Automatisch senden + der ehrliche Hinweis, nur in der Entwicklungsphase. */}
          {DEVELOPMENT_PHASE && (
            <>
              <SettingsCard>
                <div className="flex items-center gap-3">
                  <SectionTile icon={UploadCloud} tone="amber" />
                  <SettingRow
                    className="flex-1"
                    title={t("settings.diagnostics.autoSend.title")}
                    description={autoSendDesc}
                    checked={autoSend}
                    onChange={handleAutoSend}
                  />
                </div>
              </SettingsCard>
              <NoticeBox tone="warning" icon={<TriangleAlert size={16} aria-hidden="true" />}>
                {t("settings.diagnostics.devPhaseNoticeDaily")}
              </NoticeBox>
            </>
          )}

          {/* 3329af — „Jetzt senden": alles Mitgeschriebene sofort an die Entwickler. */}
          <SettingsCard>
            <div className="flex items-start gap-3">
              <SectionTile icon={SendHorizontal} tone="green" />
              <div className="flex-1 min-w-0 space-y-2">
                <div>
                  <p className="text-sm font-medium text-fg">{t("settings.diagnostics.sendNow.title")}</p>
                  <p className="text-xs text-fg-muted mt-0.5">{t("settings.diagnostics.sendNow.desc")}</p>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={handleSendNow}
                  disabled={sendState === "sending"}
                  aria-describedby={sendError ? "diag-send-now-error" : undefined}
                >
                  {sendState === "sending" ? t("settings.diagnostics.sendNow.sending") : t("settings.diagnostics.sendNow.button")}
                </Button>
                <p role="status" className="text-xs text-fg-muted">
                  {sendState === "sent" ? t("settings.diagnostics.sendNow.sent") : null}
                </p>
                <InlineError id="diag-send-now-error">{sendError}</InlineError>
              </div>
            </div>
          </SettingsCard>

          {/* 637 — Master-Schalter: alle Diagnosen auf einen Schlag ein/aus. */}
          <SettingsCard>
            <div className="flex items-center gap-3">
              <SectionTile icon={SlidersHorizontal} tone="blue" />
              <SettingRow
                className="flex-1"
                title={t("settings.diagnostics.master.title")}
                description={masterDesc}
                checked={allOn}
                indeterminate={someOn && !allOn}
                onChange={handleMaster}
              />
            </div>
          </SettingsCard>

          {/* Anruf-Diagnose (558/564a) — bestehende Sonde, hier mit eingereiht. */}
          <CallDiagnosticsSection
            isOpen={open === "call"}
            onToggle={() => toggle("call")}
            syncSignal={syncTick}
            onEnabledChange={bump}
          />

          {/* Verbindung — Signaling, Peer-Verbindung, TURN-Notweg, Datenkanal. */}
          <ProbeSection
            id="connection"
            icon={Wifi}
            tone="blue"
            isOpen={open === "connection"}
            onToggle={() => toggle("connection")}
            syncSignal={syncTick}
            onEnabledChange={bump}
          />

          {/* Zustellung (1825) — je Sendung an einen Menschen: angenommen oder nicht,
              Weckruf samt Antwort, direkt oder über den Notweg, Zeit bis zur Quittung. */}
          <ProbeSection
            id="delivery"
            icon={Send}
            tone="indigo"
            isOpen={open === "delivery"}
            onToggle={() => toggle("delivery")}
            syncSignal={syncTick}
            onEnabledChange={bump}
          />

          {/* Push-Zustellung — Weck-Ruf, Token-Registrierung, Berechtigung. */}
          <ProbeSection
            id="push"
            icon={BellRing}
            tone="violet"
            isOpen={open === "push"}
            onToggle={() => toggle("push")}
            onEnable={snapshotPushState}
            syncSignal={syncTick}
            onEnabledChange={bump}
          />

          {/* Geräte-Abgleich — Senden/Empfangen/Quittung zwischen eigenen Geräten. */}
          <ProbeSection
            id="sync"
            icon={Smartphone}
            tone="teal"
            isOpen={open === "sync"}
            onToggle={() => toggle("sync")}
            syncSignal={syncTick}
            onEnabledChange={bump}
          />

          {/* Alltag — Kalender-Abgleich, Aufgaben-Sync, Erinnerungs-Planung. */}
          <ProbeSection
            id="day"
            icon={CalendarDays}
            tone="teal"
            isOpen={open === "day"}
            onToggle={() => toggle("day")}
            syncSignal={syncTick}
            onEnabledChange={bump}
          />

          {/* 2025 — Verwalter-Brücke: die Bitten eines Kindes an seine Verwalter,
              auf beiden Geräten. Steht bei den Fehler-Sonden und nicht bei den
              Transparenz-Sonden darunter: sie beantwortet ein „geht nicht"
              (Support #128), nicht ein „zeig mir, was die App tut". */}
          <ProbeSection
            id="guardian"
            icon={Users}
            tone="teal"
            isOpen={open === "guardian"}
            onToggle={() => toggle("guardian")}
            syncSignal={syncTick}
            onEnabledChange={bump}
          />

          {/* 571 — Transparenz-Sonden: „zeig mir, was die App tut und sendet". */}
          <div className="pt-2">
            <h2 className="text-sm font-semibold text-fg">{t("settings.diagnostics.transparencyTitle")}</h2>
            <p className="mt-1 text-sm text-fg-muted">{t("settings.diagnostics.transparencyIntro")}</p>
          </div>

          {/* Chat-Versand — direkt P2P / lokal gepuffert / Nachsenden. */}
          <ProbeSection
            id="chat"
            icon={MessageSquare}
            tone="green"
            isOpen={open === "chat"}
            onToggle={() => toggle("chat")}
            syncSignal={syncTick}
            onEnabledChange={bump}
          />

          {/* Wolke-Sicherung — verschlüsselt in die eigene Cloud, Server nur Metadaten. */}
          <ProbeSection
            id="cloud"
            icon={Cloud}
            tone="cyan"
            isOpen={open === "cloud"}
            onToggle={() => toggle("cloud")}
            syncSignal={syncTick}
            onEnabledChange={bump}
          />

          {/* Welt/Entdecken — welche öffentliche Suche an den Server geht. */}
          <ProbeSection
            id="discover"
            icon={Globe}
            tone="indigo"
            isOpen={open === "discover"}
            onToggle={() => toggle("discover")}
            syncSignal={syncTick}
            onEnabledChange={bump}
          />

          {/* Server-/Netz-Anfragen — jede ausgehende Anfrage roh (Adresse + Pfad). */}
          <ProbeSection
            id="network"
            icon={Server}
            tone="pink"
            isOpen={open === "network"}
            onToggle={() => toggle("network")}
            syncSignal={syncTick}
            onEnabledChange={bump}
          />

          {/* Sensor-Zugriffe — Kamera / Mikrofon / Standort an und aus. */}
          <ProbeSection
            id="sensors"
            icon={Camera}
            tone="amber"
            isOpen={open === "sensors"}
            onToggle={() => toggle("sensors")}
            syncSignal={syncTick}
            onEnabledChange={bump}
          />

          {/* Ladezeiten (4433g) — Start und Öffnen der Bildschirme, nur Millisekunden. */}
          <ProbeSection
            id="speed"
            icon={Gauge}
            tone="indigo"
            isOpen={open === "speed"}
            onToggle={() => toggle("speed")}
            syncSignal={syncTick}
            onEnabledChange={bump}
          />
        </div>
      </div>
    </div>
  );
}
