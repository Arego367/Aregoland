import { useState } from "react";
import { Bell, MessageCircle, Phone, Volume2, BellRing, ListChecks, UserCheck, Moon, MessageSquare, ListPlus, Sparkles, ArrowUpCircle, PhoneIncoming, ShieldAlert } from "lucide-react";
import { isChildAccount } from "@/app/lib/child-lock";
import AppHeader from "../AppHeader";
import Toggle from "../Toggle";
import SettingsCard from "../SettingsCard";
import NoticeBox from "../NoticeBox";
import RadioCardGroup, { type RadioCardOption } from "../RadioCardGroup";
import { ConfirmDialog } from "@/app/components/ui/AppDialog";
import {
  CHILD_ALLOWED_TRIGGERS,
  loadPushTriggerSettings,
  savePushTriggerSettings,
  type PushTriggerKey,
  type PushTriggerSettings,
} from "@/app/lib/push-triggers";
import {
  loadNotifContentSettings,
  saveNotifContentSettings,
  chatPreviewOptInAllowed,
  CHAT_PREVIEW_ORDER,
  type ChatPreviewLevel,
  type NotifContentSettings,
} from "@/app/lib/notif-content";
import {
  loadNotifSettings,
  saveNotifSettings,
  type NotifSettings,
} from "@/app/lib/notif-settings";
import {
  loadQuietHours,
  saveQuietHours,
  loadGuardianQuietHours,
  type QuietHoursSettings,
} from "@/app/lib/quiet-hours";
import QuietHoursEditor from "./QuietHoursEditor";

interface NotificationsTabProps {
  onBack: () => void;
  t: (key: string, opts?: Record<string, unknown>) => string;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  onOpenSearch: () => void;
}

export default function NotificationsTab({ onBack, t, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, onOpenSearch }: NotificationsTabProps) {
  const [notif, setNotif] = useState<NotifSettings>(loadNotifSettings);
  const [triggers, setTriggers] = useState<PushTriggerSettings>(loadPushTriggerSettings);
  const [content, setContent] = useState<NotifContentSettings>(loadNotifContentSettings);
  // 446f: Eigene Ruhezeiten + (nur Kind) die vom Verwalter gesetzten, schreibgeschützt.
  const [quiet, setQuiet] = useState<QuietHoursSettings>(loadQuietHours);
  const guardianQuiet = isChildAccount() ? loadGuardianQuietHours() : null;
  // 446e/448aq: Beim HOCHstellen (Anruf-Name an, oder Chat-Vorschau auf eine
  // mehr verratende Stufe) erst den Forensik-Hinweis bestätigen lassen. Diese
  // Stelle merkt sich, was ansteht.
  const [pendingConfirm, setPendingConfirm] = useState<
    { kind: "caller" } | { kind: "preview"; level: ChatPreviewLevel } | null
  >(null);
  const child = isChildAccount();
  // 459h (Aras): Das Hochstellen der Chat-Vorschau (Absender/Inhalt zeigen, läuft
  // über Google) ist ein Opt-in NUR für FSK-18-verifizierte Konten. Alle anderen
  // sehen die Auswahl gar nicht — sie bleiben auf der zuverlässig-anonymen
  // „Neue Nachricht". Die Datenschicht (effectiveChatPreviewLevel) erzwingt das
  // zusätzlich, falls lokal je eine höhere Stufe gespeichert wurde.
  const canRevealChat = chatPreviewOptInAllowed();

  const toggleNotif = (key: keyof NotifSettings) => {
    if (key === "push" && !notif.push && "Notification" in window) {
      // Aufgabe 316d: Ohne Browser-Erlaubnis kann nichts feuern — den Schalter
      // dann NICHT auf „an“ setzen, sonst täuscht er Bereitschaft vor. Der rote
      // Hinweis weiter unten erklärt, dass die Erlaubnis im Browser fehlt.
      if (Notification.permission === "denied") return;
      // Aufgabe 350a: nach erteilter Erlaubnis das Web-Push-Abo nachziehen.
      if (Notification.permission === "default") {
        Notification.requestPermission().then(() => {
          window.dispatchEvent(new CustomEvent("aregoland:notifications-changed"));
        });
      }
    }
    const next = { ...notif, [key]: !notif[key] };
    setNotif(next);
    saveNotifSettings(next);
    // Aufgabe 350a: usePushRouting hört darauf und legt das Web-Push-Abo an bzw.
    // meldet es ab (nur beim Master-Schalter relevant, schadet sonst nicht).
    window.dispatchEvent(new CustomEvent("aregoland:notifications-changed"));
  };

  const toggleTrigger = (key: PushTriggerKey) => {
    const next = { ...triggers, [key]: !triggers[key] };
    setTriggers(next);
    savePushTriggerSettings(next);
  };

  // 446e/448aq: Inhalts-Auswahl persistieren.
  const persistContent = (next: NotifContentSettings) => {
    setContent(next);
    saveNotifContentSettings(next);
  };
  // Anruf-Name: AUSschalten sofort; EINschalten über den Forensik-Hinweis.
  const toggleCallerName = () => {
    if (!content.caller_name) setPendingConfirm({ kind: "caller" });
    else persistContent({ ...content, caller_name: false });
  };
  // Chat-Vorschau: auf eine MEHR verratende Stufe geht über den Forensik-Hinweis;
  // gleich bleiben oder runterstufen (weniger verraten) ist sofort.
  const chooseChatPreview = (level: ChatPreviewLevel) => {
    const raising =
      CHAT_PREVIEW_ORDER.indexOf(level) > CHAT_PREVIEW_ORDER.indexOf(content.chat_preview);
    if (raising) setPendingConfirm({ kind: "preview", level });
    else persistContent({ ...content, chat_preview: level });
  };
  const applyConfirm = () => {
    if (!pendingConfirm) return;
    if (pendingConfirm.kind === "caller") persistContent({ ...content, caller_name: true });
    else persistContent({ ...content, chat_preview: pendingConfirm.level });
    setPendingConfirm(null);
  };

  const toggleItems: { key: keyof NotifSettings; icon: typeof Bell; label: string; desc: string }[] = [
    { key: "push", icon: BellRing, label: t("settings.notifPush"), desc: t("settings.notifPushDesc") },
    { key: "messages", icon: MessageCircle, label: t("settings.notifMessages"), desc: t("settings.notifMessagesDesc") },
    { key: "calls", icon: Phone, label: t("settings.notifCalls"), desc: t("settings.notifCallsDesc") },
    { key: "sounds", icon: Volume2, label: t("settings.notifSounds"), desc: t("settings.notifSoundsDesc") },
  ];

  const triggerItems: { key: PushTriggerKey; icon: typeof Bell; label: string; desc: string }[] = [
    { key: "task_member_done", icon: UserCheck, label: t("settings.notifTaskMemberDone"), desc: t("settings.notifTaskMemberDoneDesc") },
    { key: "task_member_snoozed", icon: Moon, label: t("settings.notifTaskMemberSnoozed"), desc: t("settings.notifTaskMemberSnoozedDesc") },
    { key: "list_item_member_done", icon: ListChecks, label: t("settings.notifListItemMemberDone"), desc: t("settings.notifListItemMemberDoneDesc") },
    { key: "list_item_member_added", icon: ListPlus, label: t("settings.notifListItemMemberAdded"), desc: t("settings.notifListItemMemberAddedDesc") },
    { key: "task_comment", icon: MessageSquare, label: t("settings.notifTaskComment"), desc: t("settings.notifTaskCommentDesc") },
    { key: "task_threshold_reached", icon: Sparkles, label: t("settings.notifTaskThresholdReached"), desc: t("settings.notifTaskThresholdReachedDesc") },
    { key: "task_parent_auto_done", icon: ArrowUpCircle, label: t("settings.notifTaskParentAutoDone"), desc: t("settings.notifTaskParentAutoDoneDesc") },
  ];

  const chatPreviewOptions: RadioCardOption<ChatPreviewLevel>[] = [
    { value: "none", label: t("settings.notifChatPreviewNone"), description: t("settings.notifChatPreviewNoneDesc") },
    { value: "sender", label: t("settings.notifChatPreviewSender"), description: t("settings.notifChatPreviewSenderDesc") },
    { value: "full", label: t("settings.notifChatPreviewFull"), description: t("settings.notifChatPreviewFullDesc") },
  ];

  const visibleTriggerItems = child
    ? triggerItems.filter((it) => CHILD_ALLOWED_TRIGGERS.includes(it.key))
    : triggerItems;

  // Aufgabe 316d: Push gilt nur als „an“, wenn auch die Browser-Erlaubnis vorliegt.
  // So zeigt der Schalter bei verweigerter Erlaubnis ehrlich „aus“ statt „an“.
  const pushBlocked = ("Notification" in window) && Notification.permission === "denied";
  const masterOn = notif.push && !pushBlocked;
  const effectiveChecked = (key: keyof NotifSettings) => (key === "push" ? masterOn : notif[key]);

  return (
    <div className="flex flex-col h-screen w-full bg-background text-fg font-sans">
      <AppHeader
        title={t("settings.notifications")}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
        search={{ onToggle: onOpenSearch, active: false, label: t('settings.searchToggle') }}
      />
      <div className="flex-1 overflow-y-auto p-4">
        <div className="space-y-4 max-w-lg mx-auto">
          <SettingsCard padding="none">
            {toggleItems.map(({ key, icon: Icon, label, desc }) => (
              <div key={key} className="flex items-center justify-between p-4 border-b border-line last:border-0">
                <div className="flex items-center gap-3">
                  <div className={`p-2 rounded-lg ${effectiveChecked(key) ? "bg-icon-violet-soft text-icon-violet" : "bg-surface-2 text-fg-muted"}`}>
                    <Icon size={18} aria-hidden="true" />
                  </div>
                  <div>
                    <div className="font-medium text-sm text-fg">{label}</div>
                    <div className="text-xs text-fg-muted">{desc}</div>
                  </div>
                </div>
                <Toggle
                  checked={effectiveChecked(key)}
                  onChange={() => toggleNotif(key)}
                  aria-label={label}
                />
              </div>
            ))}
          </SettingsCard>

          <div>
            <h2 className="text-sm font-semibold text-fg-muted px-1 mb-2">{t("settings.notifTaskTriggersTitle")}</h2>
            <p className="text-xs text-fg-muted px-1 mb-3">{t("settings.notifTaskTriggersDesc")}</p>
            <SettingsCard padding="none" className={masterOn ? "" : "opacity-50"}>
              {visibleTriggerItems.map(({ key, icon: Icon, label, desc }) => (
                <div key={key} className="flex items-center justify-between p-4 border-b border-line last:border-0">
                  <div className="flex items-center gap-3">
                    <div className={`p-2 rounded-lg ${triggers[key] && masterOn ? "bg-icon-violet-soft text-icon-violet" : "bg-surface-2 text-fg-muted"}`}>
                      <Icon size={18} aria-hidden="true" />
                    </div>
                    <div>
                      <div className="font-medium text-sm text-fg">{label}</div>
                      <div className="text-xs text-fg-muted">{desc}</div>
                    </div>
                  </div>
                  <Toggle
                    checked={triggers[key]}
                    onChange={() => toggleTrigger(key)}
                    disabled={!masterOn}
                    aria-label={label}
                  />
                </div>
              ))}
            </SettingsCard>
            {child && (
              <p className="text-xs text-fg-muted px-1 mt-2">{t("settings.notifTaskTriggersChildHint")}</p>
            )}
          </div>

          <div>
            <h2 className="text-sm font-semibold text-fg-muted px-1 mb-2">{t("settings.notifContentTitle")}</h2>
            <p className="text-xs text-fg-muted px-1 mb-3">{t("settings.notifContentDesc")}</p>

            {/* Anruf-Name bleibt EIN Schalter (an/aus). */}
            <SettingsCard padding="none">
              <div className="flex items-center justify-between p-4">
                <div className="flex items-center gap-3">
                  <div className={`p-2 rounded-lg ${content.caller_name ? "bg-icon-violet-soft text-icon-violet" : "bg-surface-2 text-fg-muted"}`}>
                    <PhoneIncoming size={18} aria-hidden="true" />
                  </div>
                  <div>
                    <div className="font-medium text-sm text-fg">{t("settings.notifContentCallerName")}</div>
                    <div className="text-xs text-fg-muted">{t("settings.notifContentCallerNameDesc")}</div>
                  </div>
                </div>
                <Toggle
                  checked={content.caller_name}
                  onChange={toggleCallerName}
                  aria-label={t("settings.notifContentCallerName")}
                />
              </div>
            </SettingsCard>

            {/* 459h: Chat-Vorschau-Auswahl (sender/full → über Google) NUR für
                FSK-18-Konten. Alle anderen sehen sie gar nicht und bleiben auf
                der zuverlässig-anonymen „Neue Nachricht". */}
            {canRevealChat && (
              <>
                <h3 className="text-sm font-medium text-fg px-1 mt-4 mb-1">{t("settings.notifChatPreviewTitle")}</h3>
                <p className="text-xs text-fg-muted px-1 mb-2">{t("settings.notifChatPreviewDesc")}</p>
                <RadioCardGroup
                  options={chatPreviewOptions}
                  value={content.chat_preview}
                  onChange={chooseChatPreview}
                  ariaLabel={t("settings.notifChatPreviewTitle")}
                />

                <NoticeBox tone="warning" className="mt-2" icon={<ShieldAlert size={16} />}>
                  {t("settings.notifContentForensicHint")}
                </NoticeBox>
              </>
            )}
          </div>

          <div>
            <h2 className="text-sm font-semibold text-fg-muted px-1 mb-2">{t("settings.quietHoursTitle")}</h2>
            <p className="text-xs text-fg-muted px-1 mb-3">{t("settings.quietHoursDesc")}</p>
            <SettingsCard padding="md">
              <QuietHoursEditor
                value={quiet}
                onChange={(next) => { setQuiet(next); saveQuietHours(next); }}
                t={t}
              />
            </SettingsCard>
            {guardianQuiet && guardianQuiet.enabled && guardianQuiet.windows.length > 0 && (
              <div className="mt-2">
                <NoticeBox tone="info" icon={<Moon size={16} />}>
                  {t("settings.quietHoursGuardianHint")}
                </NoticeBox>
                <SettingsCard padding="md" className="mt-2">
                  <ul className="space-y-1.5">
                    {guardianQuiet.windows.map((w) => (
                      <li key={w.id} className="text-sm text-fg">
                        <span className="font-medium">{w.label || t("settings.quietHoursUnnamed")}</span>
                        <span className="text-fg-muted"> · {w.start}–{w.end} · {w.days.map((d) => t("settings.quietDaysShort").split(",")[d]).join(" ")}</span>
                      </li>
                    ))}
                  </ul>
                </SettingsCard>
              </div>
            )}
          </div>

          {("Notification" in window && Notification.permission === "denied") && (
            <NoticeBox tone="danger">
              {t("settings.notifBlocked")}
            </NoticeBox>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={pendingConfirm !== null}
        onOpenChange={(o) => { if (!o) setPendingConfirm(null); }}
        title={t("settings.notifContentConfirmTitle")}
        description={t("settings.notifContentConfirmBody")}
        confirmLabel={t("settings.notifContentConfirmOk")}
        onConfirm={applyConfirm}
      />
    </div>
  );
}
