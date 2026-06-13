import { useState } from "react";
import { Bell, MessageCircle, Phone, Volume2, BellRing, ListChecks, UserCheck, Moon, MessageSquare, ListPlus, Sparkles, ArrowUpCircle, PhoneIncoming, User, Eye, ShieldAlert } from "lucide-react";
import { isChildAccount } from "@/app/lib/child-lock";
import AppHeader from "../AppHeader";
import Toggle from "../Toggle";
import SettingsCard from "../SettingsCard";
import NoticeBox from "../NoticeBox";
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
  type NotifContentKey,
  type NotifContentSettings,
} from "@/app/lib/notif-content";
import {
  loadQuietHours,
  saveQuietHours,
  loadGuardianQuietHours,
  type QuietHoursSettings,
} from "@/app/lib/quiet-hours";
import QuietHoursEditor from "./QuietHoursEditor";

const NOTIF_KEY = "aregoland_notifications";

interface NotifSettings {
  push: boolean;
  messages: boolean;
  calls: boolean;
  sounds: boolean;
}

function loadNotifSettings(): NotifSettings {
  try { return { push: true, messages: true, calls: true, sounds: true, ...JSON.parse(localStorage.getItem(NOTIF_KEY) ?? "{}") }; }
  catch { return { push: true, messages: true, calls: true, sounds: true }; }
}

function saveNotifSettings(s: NotifSettings) { localStorage.setItem(NOTIF_KEY, JSON.stringify(s)); }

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
  // 446e: Beim Einschalten eines Inhalts-Schalters erst den Forensik-Hinweis
  // bestätigen lassen — diese Stelle merkt sich, welcher Schalter ansteht.
  const [confirmKey, setConfirmKey] = useState<NotifContentKey | null>(null);
  const child = isChildAccount();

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

  // 446e: Inhalts-Schalter. AUSschalten ist sofort; EINschalten geht über die
  // Bestätigung mit Forensik-Hinweis (setConfirmKey), erst danach setContentKey.
  const setContentKey = (key: NotifContentKey, value: boolean) => {
    const next = { ...content, [key]: value };
    setContent(next);
    saveNotifContentSettings(next);
  };
  const toggleContent = (key: NotifContentKey) => {
    if (!content[key]) setConfirmKey(key);
    else setContentKey(key, false);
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

  const contentItems: { key: NotifContentKey; icon: typeof Bell; label: string; desc: string }[] = [
    { key: "caller_name", icon: PhoneIncoming, label: t("settings.notifContentCallerName"), desc: t("settings.notifContentCallerNameDesc") },
    { key: "chat_sender", icon: User, label: t("settings.notifContentChatSender"), desc: t("settings.notifContentChatSenderDesc") },
    { key: "chat_content", icon: Eye, label: t("settings.notifContentChatContent"), desc: t("settings.notifContentChatContentDesc") },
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
            <SettingsCard padding="none">
              {contentItems.map(({ key, icon: Icon, label, desc }) => (
                <div key={key} className="flex items-center justify-between p-4 border-b border-line last:border-0">
                  <div className="flex items-center gap-3">
                    <div className={`p-2 rounded-lg ${content[key] ? "bg-icon-violet-soft text-icon-violet" : "bg-surface-2 text-fg-muted"}`}>
                      <Icon size={18} aria-hidden="true" />
                    </div>
                    <div>
                      <div className="font-medium text-sm text-fg">{label}</div>
                      <div className="text-xs text-fg-muted">{desc}</div>
                    </div>
                  </div>
                  <Toggle
                    checked={content[key]}
                    onChange={() => toggleContent(key)}
                    aria-label={label}
                  />
                </div>
              ))}
            </SettingsCard>
            <NoticeBox tone="warning" className="mt-2" icon={<ShieldAlert size={16} />}>
              {t("settings.notifContentForensicHint")}
            </NoticeBox>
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
        open={confirmKey !== null}
        onOpenChange={(o) => { if (!o) setConfirmKey(null); }}
        title={t("settings.notifContentConfirmTitle")}
        description={t("settings.notifContentConfirmBody")}
        confirmLabel={t("settings.notifContentConfirmOk")}
        onConfirm={() => { if (confirmKey) setContentKey(confirmKey, true); setConfirmKey(null); }}
      />
    </div>
  );
}
